mod credentials;
mod openai;

use std::{sync::Mutex, time::{Duration, Instant}};
use tauri::{ipc::Response, State};
use tokio::sync::oneshot;
use uuid::Uuid;

// Only a presence bit crosses IPC on reads. The key, endpoint and HTTP
// client belong to the native adapter.
#[tauri::command]
pub fn ai_key_status() -> Result<bool, &'static str> {
    Ok(credentials::read(credentials::TARGET)?.is_some())
}

#[tauri::command]
pub fn ai_set_key(key: String) -> Result<(), &'static str> {
    let secret = credentials::Secret::new(key);
    let key = secret.trim();
    if key.is_empty() || key.len() > 2560 || !key.bytes().all(|b| b.is_ascii_graphic()) {
        return Err("invalid-key");
    }
    credentials::store(credentials::TARGET, key)
}

#[tauri::command]
pub fn ai_forget_key() -> Result<(), &'static str> {
    credentials::forget(credentials::TARGET)
}

struct Job {
    id: String,
    reserved: Instant,
    _cancel_on_drop: oneshot::Sender<()>,
    receiver: Option<oneshot::Receiver<()>>,
}

#[derive(Default)]
pub struct ImageJobs(Mutex<Option<Job>>);

impl ImageJobs {
    fn reserve(&self) -> Result<String, &'static str> {
        let mut active = self.0.lock().map_err(|_| "busy")?;
        // Recover an unused reservation if the WebView reloaded before submit.
        if active.as_ref().is_some_and(|j| j.receiver.is_none() || j.reserved.elapsed() < Duration::from_secs(30)) {
            return Err("busy");
        }
        let id = Uuid::new_v4().to_string();
        let (sender, receiver) = oneshot::channel();
        *active = Some(Job { id: id.clone(), reserved: Instant::now(), _cancel_on_drop: sender, receiver: Some(receiver) });
        Ok(id)
    }

    fn claim(&self, id: &str) -> Result<oneshot::Receiver<()>, &'static str> {
        self.0.lock().map_err(|_| "busy")?.as_mut()
            .filter(|j| j.id == id).and_then(|j| j.receiver.take()).ok_or("cancelled")
    }

    fn release(&self, id: &str) -> bool {
        let Ok(mut active) = self.0.lock() else { return false };
        if active.as_ref().is_some_and(|j| j.id == id) {
            *active = None;
            true
        } else { false }
    }
}

#[tauri::command]
pub fn ai_prepare(jobs: State<'_, ImageJobs>) -> Result<String, &'static str> { jobs.reserve() }

#[tauri::command]
pub fn ai_cancel(jobs: State<'_, ImageJobs>, id: String) { jobs.release(&id); }

#[tauri::command]
pub async fn ai_generate(jobs: State<'_, ImageJobs>, id: String, options: openai::GenerateOptions) -> Result<Response, &'static str> {
    let cancel = jobs.claim(&id)?;
    let result = tokio::select! {
        biased;
        _ = cancel => Err("cancelled"),
        result = openai::generate(options) => result,
    };
    if !jobs.release(&id) { return Err("cancelled"); }
    result.map(Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn job_handles_are_single_use_and_cancel_only_the_named_request() {
        let jobs = ImageJobs::default();
        let old = jobs.reserve().unwrap();
        assert!(jobs.reserve().is_err());
        let cancelled = jobs.claim(&old).unwrap();
        assert!(jobs.claim(&old).is_err());
        assert!(jobs.release(&old));
        assert!(cancelled.await.is_err());
        let next = jobs.reserve().unwrap();
        assert!(!jobs.release(&old));
        assert!(jobs.claim(&old).is_err());
        assert!(jobs.claim(&next).is_ok());
        assert!(jobs.release(&next));
    }
}
