// in-app 说明书内容 SSoT（user 2026-09-02「内置 readme panel…这是第一个用例」）。created 2026-09-02 by Claude Fable 5.1.
// 每节 = { id（可深链：#help/<id>）, title, body }，四语同居同 i18n/strings.ts 纪律（zh/en/ja 必填，tok 可选→fallback en）。
// body 是 md-lite（段落 / `- ` 列表 / **粗体** / [文字](https://…)），渲染在 readme-panel.ts。
// 加一节 = 在这里加一条；toast / 状态栏 / 外链只需引用 id。措辞 user 过目（第一节基底 = README FAQ + itch 页文案）。
import type { Entry } from "./i18n/strings.ts";
import { APP_NAME, INKSOUL_VERSION } from "./config.ts";
import { WEEBPAINT_VERSION } from "./version.ts";
import { deployment } from "./deployment.ts";
const desktop = deployment() === "desktop";

export interface ReadmeSection { id: string; title: Entry; body: Entry; }

export const README_SECTIONS: ReadmeSection[] = [
  {
    id: "inksoul",
    title: { zh: `${APP_NAME} · ${INKSOUL_VERSION}`, en: `InkSoul · ${INKSOUL_VERSION}`, ja: `InkSoul · ${INKSOUL_VERSION}` },
    body: {
      zh: `**本地画室**。无需账号，画作保存为 .ora 文件，可保留图层继续编辑。${desktop ? "" : "连接本地文件夹后，可以在图库里管理作品。"}

- 点一下已选中的顶栏画笔打开笔架，选择「侧锋扁笔」；点卡片上的「编辑」可在试画纸上比较笔锋方向。鼠标或直立用笔沿用笔尖角度。
- 「材质铅笔」轻扫时露出纸纹，重压时笔迹加深。已有笔架可导入单支预设，或在普通画笔的设置里开启「铅笔纸纹」并调高压感对不透明度的影响。
- 选择前景色后，用「湿边水彩」在试画纸上铺一片淡色。同一笔内折返，深边跟随整片轮廓。抬笔后再叠一笔，交叠处会加深。普通画笔也可在「高级 → 笔迹重叠」里选择「水彩湿边」。
- ${desktop ? "当前为桌面预览版。Ctrl+O 打开，Ctrl+S 保存，Ctrl+Shift+S 另存为。打开已有文件后可点「接着改」解锁。F11 切换全屏。" : "当前是浏览器预览版。也可运行项目中的 Start-InkSoul-Desktop.ps1 打开桌面预览。"}
${desktop ? "- 关闭有未保存修改的窗口时，可保存并退出、丢弃并退出或取消。异常退出后，重新打开 InkSoul 可将快照恢复为待保存的副本。\n- 在设置中启用生成式 AI，然后打开「文件 → AI 生成图层」。保存自己的 OpenAI API 密钥，输入描述并点击「生成一张」。最近的结果可手动插入或清除。" : "- AI 生图可在 Windows 桌面版使用。"}
- 从 M0 继续：先用旧版本导出 .ora，再从「文件 → 新建 / 打开」打开。旧版的设置、画作缓存和恢复备份保留在原存储空间中，不会自动转移或清理。
- 需要找回旧版画作时，先停止当前预览，再在项目目录运行 \`Open-M0-Recovery.ps1\`。使用原来的浏览器、地址和端口导出作品。
- 这里的崩溃备份不能替代文件保存；请定期保存画作。

绘画底座：[WeebPaint](https://github.com/fangzhangmnm/weebpaint) ${WEEBPAINT_VERSION}，MIT 许可证。保留上游工程格式及许可证。`,
      en: `**Local studio**. No account required. Save layered artwork as .ora files.${desktop ? "" : " Connect a local folder to manage a gallery."}

- Open the brush rack from the pen tool and try the tilt flat brush. Edit it to try the nib on the scratchpad; a mouse or upright pen uses the set angle.
- Select Graphite pencil for paper tooth that shows through a light pass and fills at higher pressure. With an existing rack, import the single preset or enable Graphite grain and raise the brush's pressure-to-opacity response.
- Choose a foreground color and try Wet-edge watercolor. One stroke leaves a pale wash with a darker outer edge. Lift and paint over it to glaze. Watercolor edges is also available under the brush overlap setting.
- ${desktop ? "Desktop preview. Ctrl+O opens a file, Ctrl+S saves, and Ctrl+Shift+S saves as a new file. Choose Keep editing to unlock an opened file. F11 toggles fullscreen." : "Browser preview. Run Start-InkSoul-Desktop.ps1 from the project to open the desktop preview."}
${desktop ? "- When closing a window with unsaved changes, you can save and quit, discard and quit, or cancel. After an abnormal exit, reopen InkSoul to recover a snapshot as an unsaved copy.\n- Enable generative AI in Settings, then open File → Generate AI layer. Save your OpenAI API key, enter a prompt and choose Generate one image. Insert or clear your latest result from the same panel." : "- Image generation is available in the Windows desktop app."}
- Continuing from M0: export .ora from the old build, then open it from File → New / Open. Existing settings, cached artwork and recovery copies stay in their original storage. They are not automatically migrated or deleted.
- To access M0, stop this preview and run \`Open-M0-Recovery.ps1\` from the project folder. Use the original browser, address and port to export your work.
- Recovery copies do not replace saving your artwork to a file.

Drawing foundation: [WeebPaint](https://github.com/fangzhangmnm/weebpaint) ${WEEBPAINT_VERSION}, MIT license. Its project format and license are preserved.`,
      ja: `**ローカルスタジオ**。アカウントは不要です。レイヤーを含む .ora ファイルを保存できます。${desktop ? "" : "ローカルフォルダーを接続して作品を管理できます。"}

- 選択中のペンを押してブラシ棚を開き、「傾き平筆」を選んでください。編集画面の試し描きでペン先の向きを確認できます。マウスと直立時は設定角度を使います。
- 「紙目鉛筆」は軽くなぞると紙目が残り、強く押すと濃くなります。既存のブラシ棚には単体プリセットを読み込めます。
- 描画色を選んで「水彩にじみ筆」を試してください。一筆で淡く塗ると外縁に色がたまり、筆を離して重ねると濃くなります。通常のブラシも重なり設定で「水彩のにじみ縁」を選べます。
- ${desktop ? "デスクトッププレビューです。Ctrl+O で開く、Ctrl+S で保存、Ctrl+Shift+S で別名保存します。「編集を続ける」でロックを解除できます。F11 で全画面表示を切り替えます。" : "ブラウザプレビューです。Start-InkSoul-Desktop.ps1 でデスクトップ版を開けます。"}
${desktop ? "- 未保存の変更がある場合、保存して終了、破棄して終了、キャンセルから選択できます。異常終了後に InkSoul を開き直すと、スナップショットを未保存のコピーとして復元できます。\n- 設定で生成 AI を有効にし、「ファイル → AI レイヤー生成」を開いてください。OpenAI API キーを保存し、説明を入力して「1 枚生成」を選びます。最新の画像の挿入や消去もできます。" : "- AI 画像生成は Windows デスクトップ版で利用できます。"}
- M0 の作品は旧版から .ora に書き出し、「ファイル → 新規 / 開く」から読み込んでください。旧版の設定・作品キャッシュ・復旧コピーは元の保存領域に残り、自動移行や削除は行いません。
- M0 を開くには、プレビューを停止し、プロジェクトフォルダーで \`Open-M0-Recovery.ps1\` を実行します。元と同じブラウザー、アドレス、ポートで作品を書き出してください。
- 復旧コピーだけに頼らず、作品をファイルに保存してください。

描画基盤：[WeebPaint](https://github.com/fangzhangmnm/weebpaint) ${WEEBPAINT_VERSION}、MIT ライセンス。プロジェクト形式とライセンスを維持しています。`,
    },
  },
  {
    id: "windows-ink",
    title: {
      zh: "Windows 上没有压感？",
      en: "No pen pressure on Windows?",
      ja: "Windows で筆圧が効かない？",
    },
    body: {
      zh: `浏览器只能通过 **Windows Ink** 拿到笔压。如果你在 Windows 上用数位板画出来的线条粗细恒定，多半是驱动把笔当成了鼠标在发送。

- 打开数位板驱动面板（Huion 绘王 / XP-Pen / Wacom），在数位笔设置里勾选 **启用 Windows Ink**。
- **关闭所有浏览器窗口再重新打开**，回到 InkSoul。
- 用带压感的笔刷试一笔；名字带「固定」的笔刷本来就不响应压感。

这和 Clip Studio Paint（优动漫）/ Photoshop 不冲突：它们可以继续用 WinTab。如果开了 Windows Ink 之后出现墨迹波纹或长按弹右键菜单，去 Windows 设置 →「笔和 Windows Ink」里关掉即可。`,
      en: `Browsers only receive pen pressure through **Windows Ink**. If your strokes come out at a constant width on a Windows PC with a pen tablet, the driver is most likely sending mouse input instead.

- Open your tablet driver panel (Huion / XP-Pen / Wacom) and enable **Windows Ink** in its pen settings.
- **Close every browser window and reopen it**, then come back to InkSoul.
- Try a pressure brush; the brushes whose names say "fixed" ignore pressure by design.

This doesn't conflict with Clip Studio Paint or Photoshop: they can keep using WinTab. If Windows Ink brings back the ink ripple or the long-press right-click menu, turn those off in Windows Settings → Pen & Windows Ink.`,
      ja: `ブラウザは **Windows Ink** 経由でしか筆圧を受け取れません。Windows でペンタブレットを使っていて線の太さが一定なら、ドライバーがペンをマウスとして送っている可能性が高いです。

- タブレットドライバーの設定（Huion / XP-Pen / Wacom）を開き、ペン設定で **Windows Ink を有効** にします。
- **ブラウザのウィンドウをすべて閉じてから開き直し**、InkSoul に戻ります。
- 筆圧対応のブラシで一筆試してください。名前に「固定」が付くブラシは筆圧に反応しない仕様です。

Clip Studio Paint や Photoshop とは干渉しません（そちらは WinTab を使い続けられます）。Windows Ink を有効にしてインクの波紋や長押し右クリックが出る場合は、Windows の設定 →「ペンと Windows Ink」で無効にできます。`,
    },
  },
];
