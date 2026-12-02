import { registerFilter } from "../filters.ts";
import { t } from "../i18n/index.ts";
import { GAMMA_MIN, GAMMA_MAX, LevelsKernel, levelsHistogram, type LevelsParams } from "../backend/filters/levels-kernel.ts";

type LevelKey = "black" | "gamma" | "white";
type Limits = [number, number];
interface LevelsState {
  params: LevelsParams;
  srcImg: ImageData;
  maskData: Uint8Array | null;
  active: { name: string };
  logHistogram?: boolean;
}

function addHistogram(container: HTMLElement, state: LevelsState, { bins, count }: ReturnType<typeof levelsHistogram>) {
  const peak = Math.max(1, ...bins);
  const figure = document.createElement("figure");
  figure.className = "levels-chart";
  figure.innerHTML = `<figcaption><strong></strong><button type="button"></button><span></span></figcaption>
    <svg viewBox="0 0 256 64" preserveAspectRatio="none" aria-hidden="true"><path/>` +
    `<line y1="0" y2="64"/><line y1="0" y2="64" class="levels-mid"/><line y1="0" y2="64"/></svg>`;
  figure.querySelector("strong")!.textContent = t("flt.levels.histogram");
  figure.querySelector("span")!.textContent = t(state.maskData ? "flt.levels.selection" : "flt.levels.layer", {
    layer: state.active.name, count: count.toLocaleString(document.documentElement.lang || undefined),
  });
  const toggle = figure.querySelector("button")!;
  toggle.textContent = t("flt.levels.log");
  toggle.title = t("flt.levels.logHint");
  toggle.disabled = count === 0;
  const path = figure.querySelector("path")!;
  const draw = () => {
    const bars: string[] = [];
    const scale = state.logHistogram ? Math.log1p : (amount: number) => amount;
    const maxHeight = scale(peak);
    bins.forEach((amount, tone) => {
      if (amount) bars.push(`M${tone},64v-${(62 * scale(amount) / maxHeight).toFixed(2)}h1V64z`);
    });
    path.setAttribute("d", bars.join(""));
    toggle.setAttribute("aria-pressed", String(!!state.logHistogram));
  };
  toggle.onclick = () => { state.logHistogram = !state.logHistogram; draw(); };
  draw();
  container.appendChild(figure);
  const markers = figure.querySelectorAll("line");
  return ({ black, gamma, white }: LevelsParams) => {
    const midpoint = black + (white - black) * 0.5 ** gamma;
    [black, midpoint, white].forEach((level, index) => {
      markers[index].setAttribute("x1", String(level + 0.5));
      markers[index].setAttribute("x2", String(level + 0.5));
    });
  };
}

export class LevelsFilter {
  static id = LevelsKernel.id;
  static title = t("flt.levels.title");
  static category = "adjustment";
  static modes = ["region"];
  static defaults = LevelsKernel.defaults;
  static bleedRadius = LevelsKernel.bleedRadius;
  static bake = LevelsKernel.bake;

  static buildBody(container: HTMLElement, state: LevelsState, onChange: () => void) {
    const { params } = state;
    const histogram = levelsHistogram(state.srcImg.data, state.maskData);
    const mark = addHistogram(container, state, histogram);
    if (!histogram.count) {
      const hint = document.createElement("p");
      hint.setAttribute("role", "status");
      hint.textContent = t("flt.levels.empty");
      container.appendChild(hint);
      mark(params);
      return;
    }
    const controls = new Map<LevelKey, { rail: HTMLInputElement; number: HTMLInputElement }>();
    const limits = (key: LevelKey): Limits => key === "black" ? [0, params.white - 1] : key === "white" ? [params.black + 1, 255] : [GAMMA_MIN, GAMMA_MAX];
    const refresh = (editing?: HTMLInputElement) => {
      for (const [key, { rail, number }] of controls) {
        const [min, max] = limits(key);
        rail.min = number.min = String(min);
        rail.max = number.max = String(max);
        rail.value = String(params[key]);
        if (number !== editing) number.value = key === "gamma" ? params[key].toFixed(2) : rail.value;
      }
      mark(params);
    };
    for (const key of ["black", "gamma", "white"] as const) {
      const row = document.createElement("div");
      row.className = "levels-control";
      const label = document.createElement("label"), rail = document.createElement("input"), number = document.createElement("input");
      label.textContent = t(`flt.levels.${key}`);
      label.htmlFor = number.id = `levels-value-${key}`;
      label.id = `levels-label-${key}`;
      rail.type = "range";
      rail.setAttribute("aria-labelledby", label.id);
      number.type = "number";
      rail.step = number.step = key === "gamma" ? "0.01" : "1";
      controls.set(key, { rail, number });
      const update = (value: number, editing?: HTMLInputElement) => {
        const changed = value !== params[key];
        params[key] = value;
        refresh(editing);
        if (changed) onChange();
      };
      rail.oninput = () => update(rail.valueAsNumber);
      number.oninput = () => {
        if (number.validity.valid && Number.isFinite(number.valueAsNumber)) update(number.valueAsNumber, number);
      };
      number.onblur = () => {
        const value = number.valueAsNumber;
        if (!Number.isFinite(value)) { refresh(); return; }
        const [min, max] = limits(key);
        update(Math.min(max, Math.max(min, key === "gamma" ? Number(value.toFixed(2)) : Math.round(value))));
      };
      number.onkeydown = event => { if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); number.blur(); } };
      row.append(label, rail, number);
      container.appendChild(row);
    }
    refresh();
  }
}

registerFilter(LevelsFilter);
