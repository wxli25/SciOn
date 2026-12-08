// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalTimers:off globalDate:off
// Stage 2 acceptance on a packaged SciOn window, in Chinese: one subject through every path the
// stage builds (general conversation with a file and an attachment, papers, citing, explaining,
// notes, comparison, chart, deliverable, memory, a note from an answer, web annotation), a second
// subject on the other agent, then a full quit and reopen, and a reopen with no agent installed.
// The agents run on the user's own accounts: each turn is counted, and --max-turns caps them.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";
import type { Locator, Page } from "playwright-core";
import {
  deskHome,
  expect,
  guestAt,
  mainWindow,
  quit,
  STEP_TIMEOUT_MS,
  type Desk,
} from "./lib/desktop-window.ts";

const TURN_TIMEOUT_MS = 420_000;

const { values } = NodeUtil.parseArgs({
  options: {
    executable: { type: "string" },
    "artifacts-dir": { type: "string" },
    show: { type: "boolean", default: false },
    "max-turns": { type: "string", default: "16" },
    // Stops after the section with this number, to try the first part of the walk.
    until: { type: "string", default: "99" },
    // Leaves the home in place to look at afterwards.
    keep: { type: "boolean", default: false },
  },
});
if (!values.executable)
  throw new Error(
    "Usage: stage2-acceptance.ts --executable <SciOn.exe> [--artifacts-dir <dir>] [--max-turns 16] [--show] [--keep]",
  );
const executable = NodePath.resolve(values.executable);
const artifactsDir = NodePath.resolve(values["artifacts-dir"] ?? "stage2-acceptance");
const maxTurns = Number(values["max-turns"]);
NodeFS.mkdirSync(artifactsDir, { recursive: true });
const scratch = deskHome({ executable, show: values.show, prefix: "scion-acceptance-" });
const { home } = scratch;
scratch.writeSettings({ language: "zh" });

const SUBJECT = "漂移研究";
const OTHER_SUBJECT = "对照课题";
const FIXTURES = NodePath.resolve(import.meta.dirname, "../apps/server/test/fixtures/research");
const TREATED = "Treated run.pdf";
const CONTROL = "Control run.pdf";
const TREATED_SENTENCE = "Signal drift fell to 0.3 percent after recalibration.";
const papersDir = NodePath.join(scratch.profile, "papers");
NodeFS.mkdirSync(papersDir);
NodeFS.copyFileSync(NodePath.join(FIXTURES, "treated.pdf"), NodePath.join(papersDir, TREATED));
NodeFS.copyFileSync(NodePath.join(FIXTURES, "control.pdf"), NodePath.join(papersDir, CONTROL));
const attachment = NodePath.join(scratch.profile, "附件说明.txt");
NodeFS.writeFileSync(attachment, "附件口令：蓝鲸-42\n");

const PAGE_TITLE = "Drift recalibration notes";
const WEB_SENTENCE = "Signal drift fell by 37 percent after weekly recalibration.";
const site = NodeHttp.createServer((_request, response) => {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${PAGE_TITLE}</title>
<style>body{font:16px/1.5 Georgia,serif;margin:40px;max-width:560px}</style></head>
<body><h1>Weekly recalibration</h1><p id="finding">${WEB_SENTENCE}</p></body></html>`);
});
await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
const address = site.address();
if (address === null || typeof address === "string") throw new Error("The test page has no port.");
const pageUrl = `http://127.0.0.1:${address.port}/notes.html`;

const Z = {
  addSubject: "添加课题",
  openSubjectFailed: "打开课题失败",
  newSubject: "新建课题",
  subjectName: "课题名称",
  togglePanel: /^切换右侧面板/,
  addPanel: "添加面板",
  papers: "论文",
  notes: "摘记",
  memory: "记忆",
  files: "文件",
  browser: /^浏览器/,
  addressBar: "搜索或输入 URL",
  annotate: "标注网页",
  importPdf: "导入 PDF",
  backToPapers: /^返回/,
  saveNote: "记下来",
  noteSaved: "摘记已保存",
  page2: "前往第 2 页",
  running: /^(停止生成|正在停止)$/,
  approve: /^(批准|允许|始终允许|批准并继续)$/,
  memoryEntry: "记忆条目",
  description: "课题说明",
  add: "添加",
  save: "保存",
  chip: (label: string) => new RegExp(`^网页标注(，|, )${label}`),
};

interface Check {
  readonly section: string;
  readonly title: string;
  ok: boolean;
  error?: string;
  readonly facts: Record<string, unknown>;
  readonly shots: string[];
}
const checks: Check[] = [];
const turns: { section: string; agent: string; prompt: string; seconds: number }[] = [];
let current: Check | undefined;

const fact = (key: string, value: unknown) => {
  if (current) current.facts[key] = value;
};

async function shot(page: Page, name: string) {
  const file = `${String(checks.length).padStart(2, "0")}-${name}.png`;
  await page.screenshot({ path: NodePath.join(artifactsDir, file) }).catch(() => {});
  current?.shots.push(file);
}

let desk: Desk | undefined;
let main: Page | undefined;

async function section(id: string, title: string, run: () => Promise<void>) {
  if (Number.parseInt(id, 10) > Number(values.until)) return;
  current = { section: id, title, ok: false, facts: {}, shots: [] };
  checks.push(current);
  const started = Date.now();
  console.log(`▶ ${id} ${title}`);
  try {
    await run();
    current.ok = true;
    console.log(`  ✓ ${Math.round((Date.now() - started) / 1000)}s`);
  } catch (error) {
    current.error = error instanceof Error ? error.message : String(error);
    console.log(`  ✗ ${current.error.split("\n")[0]}`);
    if (main && !main.isClosed()) await shot(main, `${id}-failed`);
  }
  writeRecord();
}

function writeRecord() {
  NodeFS.writeFileSync(
    NodePath.join(artifactsDir, "result.json"),
    JSON.stringify({ executable, home, pageUrl, turns, checks }, null, 2),
  );
}

const page = () => {
  expect(main && !main.isClosed(), "The main window is gone.");
  return main;
};

/** Opens the right panel on `tab`, adding the tab from the panel's menu when it is not there. */
async function openTab(tab: string | RegExp) {
  const window = page();
  const toggle = window.getByRole("button", { name: Z.togglePanel });
  if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
  const button = window.getByRole("button", {
    name: tab,
    ...(typeof tab === "string" ? { exact: true } : {}),
  });
  await NodeTimersPromises.setTimeout(500);
  if ((await button.count()) === 0) {
    await window.getByRole("button", { name: Z.addPanel, exact: true }).click();
    await window
      .getByRole("menuitem", { name: typeof tab === "string" ? new RegExp(`^${tab}`) : tab })
      .first()
      .click();
  } else await button.first().click();
}

async function closePanel() {
  const toggle = page().getByRole("button", { name: Z.togglePanel });
  if ((await toggle.getAttribute("aria-pressed")) === "true") await toggle.click();
}

/** Opens the Papers tab on its list of papers, leaving the paper it may show. */
async function paperList() {
  await openTab(Z.papers);
  const back = page().getByRole("button", { name: Z.backToPapers });
  await NodeTimersPromises.setTimeout(500);
  if (await back.count()) await back.first().click();
  await page().getByRole("button", { name: Z.importPdf }).waitFor({ timeout: STEP_TIMEOUT_MS });
}

/** Imports the PDF at `file` from the Papers tab; the tab then shows it. */
async function importPaper(file: string) {
  await paperList();
  await page().locator('input[accept=".pdf,application/pdf"]').setInputFiles(file);
  await page().getByRole("button", { name: Z.backToPapers }).waitFor({ timeout: STEP_TIMEOUT_MS });
}

async function openPaper(title: string) {
  await paperList();
  await page()
    .getByRole("button", { name: new RegExp(title) })
    .first()
    .click();
  await page().getByRole("button", { name: Z.backToPapers }).waitFor({ timeout: STEP_TIMEOUT_MS });
}

/** The items the right panel's add menu offers. */
async function panelMenu(): Promise<string[]> {
  const window = page();
  const toggle = window.getByRole("button", { name: Z.togglePanel });
  if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
  await window.getByRole("button", { name: Z.addPanel, exact: true }).click();
  const items = window.getByRole("menuitem");
  await items.first().waitFor({ timeout: STEP_TIMEOUT_MS });
  const names = (await items.allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim());
  await shot(window, "panel-menu");
  await window.keyboard.press("Escape");
  return names;
}

/** A saved conversation's address, as against a draft's or a settings page's. */
const SAVED_CONVERSATION = /#\/(?!draft\/|settings\/)[^/]+\/[^/]+/;

async function openSubject(name: string) {
  const window = page();
  const row = window.getByRole("button", { name: new RegExp(`^${name}`) }).first();
  for (let waited = 0; waited < STEP_TIMEOUT_MS; waited += 2_000) {
    const before = window.url();
    await row.click();
    try {
      await window.waitForURL(
        (url) => SAVED_CONVERSATION.test(url.href) && (url.href !== before || waited > 0),
        { timeout: 2_000 },
      );
      await window.getByRole("button", { name: Z.togglePanel }).waitFor();
      await NodeTimersPromises.setTimeout(1_000);
      return;
    } catch {
      // Still on the view the window opened with.
    }
  }
  throw new Error(`${name}'s main conversation did not open; the window is at ${window.url()}.`);
}

async function createSubject(name: string) {
  const window = page();
  await window.getByRole("button", { name: Z.addSubject, exact: true }).first().click();
  await window.getByText(Z.newSubject, { exact: true }).click();
  await window.getByPlaceholder(Z.subjectName).fill(name);
  await window.getByRole("button", { name: /^创建 \(/ }).click();
  await window.waitForURL(SAVED_CONVERSATION, { timeout: STEP_TIMEOUT_MS });
  await window.getByRole("button", { name: Z.togglePanel }).waitFor();
}

/** The subject's folder: the one under the new-subjects folder whose subject.md names it. */
function subjectRoot(name: string) {
  const projects = NodePath.join(home, "projects");
  for (const entry of NodeFS.readdirSync(projects)) {
    const file = NodePath.join(projects, entry, "subject.md");
    if (NodeFS.existsSync(file) && NodeFS.readFileSync(file, "utf8").startsWith(`# ${name}`))
      return NodePath.join(projects, entry);
  }
  throw new Error(`No folder under ${projects} holds ${name}'s subject.md.`);
}

const composer = () => page().locator('[contenteditable="true"]').first();

/** Picks the agent the next message goes to: its group in the model picker, then its first model. */
async function chooseAgent(agent: "Claude" | "Codex") {
  const window = page();
  const picker = window.locator('[data-chat-provider-model-picker="true"]').first();
  await picker.click();
  await window
    .getByRole("button", { name: new RegExp(`^${agent}`) })
    .first()
    .click();
  const option = window.getByRole("option").first();
  await option.waitFor({ timeout: STEP_TIMEOUT_MS });
  await option.click();
  await NodeTimersPromises.setTimeout(500);
  if ((await window.getByRole("option").count()) > 0) await window.keyboard.press("Escape");
  const label = (await picker.getAttribute("aria-label")) ?? "";
  fact(`model:${agent}`, label);
  return label;
}

/**
 * Waits for the turn that just started in `scope` to end: answers after the last question (which
 * holds `asked`, when given), nothing left to stop, and no change for three seconds. Approves what
 * the agent asks to run. The conversation keeps only the messages near the screen on the page, so
 * the answers are found after the question rather than counted.
 */
async function waitForTurn(scope: Locator | Page, asked?: string) {
  const window = page();
  let seen = "";
  let quiet = 0;
  const approvals: string[] = [];
  for (let waited = 0; waited < TURN_TIMEOUT_MS; waited += 1_000) {
    const approve = window.getByRole("button", { name: Z.approve });
    if (await approve.count()) {
      approvals.push((await approve.first().innerText()).trim());
      await approve.first().click();
    }
    const text = await scope.locator("[data-message-role]").evaluateAll((messages, asked) => {
      const roles = messages.map((message) => message.getAttribute("data-message-role"));
      const question = roles.lastIndexOf("user");
      if (question < 0) return "";
      if (asked && !(messages[question]!.textContent ?? "").includes(asked)) return "";
      return messages
        .slice(question + 1)
        .filter((message) => message.getAttribute("data-message-role") === "assistant")
        .map((message) => (message as HTMLElement).innerText)
        .join("\n");
    }, asked ?? "");
    const running = await window.getByRole("button", { name: Z.running }).count();
    if (running === 0 && text.trim() !== "" && text === seen) {
      if (++quiet >= 3) {
        if (approvals.length) fact("approvals", approvals);
        return text;
      }
    } else quiet = 0;
    seen = text;
    await NodeTimersPromises.setTimeout(1_000);
  }
  throw new Error("The agent's turn did not end in time.");
}

/** Types `text` after what the composer holds and sends it as one turn of `agent`. */
async function send(
  agent: string,
  text: string,
  options: { attach?: string; asked?: string } = {},
) {
  expect(turns.length < maxTurns, `This would be turn ${turns.length + 1}, over --max-turns.`);
  const window = page();
  if (options.attach) {
    await window
      .locator('input[type="file"][multiple]:not([accept])')
      .first()
      .setInputFiles(options.attach);
    await NodeTimersPromises.setTimeout(1_000);
  }
  const box = composer();
  await box.click();
  await window.keyboard.press("Control+End");
  await window.keyboard.type(text);
  const started = Date.now();
  turns.push({ section: current?.section ?? "", agent, prompt: text, seconds: 0 });
  writeRecord();
  await window.keyboard.press("Enter");
  const answer = await waitForTurn(window, options.asked ?? text.slice(0, 12));
  turns[turns.length - 1]!.seconds = Math.round((Date.now() - started) / 1000);
  fact(`answer${turns.length}`, answer.slice(0, 1500));
  return answer;
}

const PDF_MENU = { explain: 0, cite: 1, note: 2 } as const;

/**
 * Selects `quote` on page `pageNumber` of the open PDF and, given an `action`, chooses it from the
 * selection's menu.
 */
async function selectInPdf(pageNumber: number, quote: string, action?: keyof typeof PDF_MENU) {
  const window = page();
  await window
    .locator(`[data-pdf-page="${pageNumber}"]`)
    .waitFor({ state: "attached", timeout: STEP_TIMEOUT_MS });
  for (let waited = 0; waited < STEP_TIMEOUT_MS; waited += 500) {
    const text = await window
      .locator(`[data-pdf-page="${pageNumber}"]`)
      .evaluate((layer) => layer.textContent ?? "");
    if (text.includes(quote)) break;
    await NodeTimersPromises.setTimeout(500);
  }
  await window.evaluate(
    ([pageNumber, quote, open]) => {
      const layer = document.querySelector<HTMLElement>(`[data-pdf-page="${pageNumber}"]`)!;
      layer.scrollIntoView();
      const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
      let node: Node | null;
      while ((node = walker.nextNode())) {
        const start = node.textContent!.indexOf(quote as string);
        if (start < 0) continue;
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, start + (quote as string).length);
        const selection = getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
        if (!open) return;
        const box = range.getBoundingClientRect();
        layer.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX: box.left + box.width / 2,
            clientY: box.top + box.height / 2,
          }),
        );
        return;
      }
      throw new Error(`Page ${pageNumber} does not hold one text run with "${quote}".`);
    },
    [pageNumber, quote, action !== undefined] as const,
  );
  if (action !== undefined) await scratch.pickMenuItem(PDF_MENU[action]);
}

/** The passage the PDF reader marks as a source: its page and text. */
const highlightedPassage = () =>
  page().evaluate(() => {
    const range = CSS.highlights.get("scion-paper-source")?.values().next().value as
      | Range
      | undefined;
    if (!range) return null;
    const layer = range.startContainer.parentElement?.closest<HTMLElement>("[data-pdf-page]");
    return { page: layer?.dataset.pdfPage ?? null, text: range.toString() };
  });

async function waitForHighlight(quote: string) {
  for (let waited = 0; waited < STEP_TIMEOUT_MS; waited += 500) {
    const marked = await highlightedPassage();
    if (marked?.text === quote) return marked;
    await NodeTimersPromises.setTimeout(500);
  }
  throw new Error(
    `The PDF does not mark "${quote}": ${JSON.stringify(await highlightedPassage())}`,
  );
}

/** Opens `path` in the Files tab's tree, which draws in shadow roots that locators do not reach. */
async function openInFiles(path: string) {
  await openTab(Z.files);
  const click = (target: string) =>
    page().evaluate((target) => {
      for (const host of document.querySelectorAll("*")) {
        const row = host.shadowRoot?.querySelector<HTMLElement>(`[data-item-path="${target}"]`);
        if (row) {
          row.click();
          return true;
        }
      }
      return false;
    }, target);
  const folder = path.split("/").slice(0, -1).join("/") + "/";
  for (let waited = 0; waited < STEP_TIMEOUT_MS; waited += 500) {
    if (await click(path)) return;
    await click(folder);
    await NodeTimersPromises.setTimeout(500);
  }
  throw new Error(`The Files tab does not show ${path}.`);
}

/** Drags across the first run of text in the last answer that holds `pattern`, as a reader would. */
async function selectInAnswer(pattern: RegExp) {
  const window = page();
  const span = await window.evaluate((source) => {
    const pattern = new RegExp(source);
    const answers = document.querySelectorAll('[data-message-role="assistant"]');
    for (let index = answers.length - 1; index >= 0; index -= 1) {
      const walker = document.createTreeWalker(answers[index]!, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent ?? "";
        const match = pattern.exec(text);
        if (!match || match[0].length < 4) continue;
        node.parentElement!.scrollIntoView({ block: "center" });
        const character = (offset: number) => {
          const range = document.createRange();
          range.setStart(node, offset);
          range.setEnd(node, offset + 1);
          return range.getBoundingClientRect();
        };
        const first = character(match.index);
        const last = character(match.index + match[0].length - 1);
        return {
          text: match[0],
          from: { x: first.left + 1, y: first.top + first.height / 2 },
          to: { x: last.right - 1, y: last.top + last.height / 2 },
        };
      }
    }
    return null;
  }, pattern.source);
  expect(span, `No answer holds ${pattern}.`);
  await window.mouse.move(span.from.x, span.from.y);
  await window.mouse.down();
  await window.mouse.move((span.from.x + span.to.x) / 2, (span.from.y + span.to.y) / 2);
  await window.mouse.move(span.to.x, span.to.y);
  await window.mouse.up();
  return span.text;
}

const bodyText = () => page().locator("body").innerText();

/** Lines of the Chinese window still in English: whole sentences, not names or paths. */
const englishLines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^[A-Z][A-Za-z ,.'’()-]{24,}$/.test(line) && line.includes(" "));

const NOTES_FILE = "notes/hello.txt";
const CODEX_FILE = "notes/codex.txt";
const COMPARISON = "outputs/漂移对比.md";
const SUMMARY = "outputs/漂移小结.md";
const TERM = "ZD 在本课题专指传感器零点漂移（zero drift）。";
let root = "";
let otherRoot = "";

try {
  desk = await scratch.launch();
  main = await mainWindow(desk);

  await section("1-shell", "外壳：名称、关于页、设置清单、右侧加号", async () => {
    const window = page();
    const start = new URL(window.url()).hash;
    const title = await window.title();
    fact("windowTitle", title);
    expect(title.includes("SciOn") && !title.includes("T3"), `窗口标题是 "${title}"。`);
    await shot(window, "first-screen");
    await window.evaluate(() => {
      globalThis.location.hash = "#/settings/about";
    });
    await window.getByText(/基于 T3 Code 源码的非官方衍生版本/).waitFor();
    const about = await bodyText();
    fact("about", about.slice(0, 600));
    fact("englishOnAbout", englishLines(about));
    // SciOn publishes no release feed, so the page offers no update check.
    for (const absent of ["检查更新", "更新通道", "update feed"])
      expect(!about.includes(absent), `关于页出现了「${absent}」。`);
    await shot(window, "about");
    const pages = await window
      .locator("[data-settings-section]")
      .evaluateAll((items) => items.map((item) => (item.textContent ?? "").trim()));
    fact("settingsPages", pages);
    for (const hidden of ["差异", "源代码管理", "工作树", "设备", "连接", "访问"])
      expect(!pages.some((name) => name.includes(hidden)), `设置左栏出现了「${hidden}」。`);
    expect(pages.includes("科研"), `设置左栏没有「科研」：${pages.join("、")}`);
    await window.evaluate(() => {
      globalThis.location.hash = "#/settings/research";
    });
    await window.getByText("论文库", { exact: true }).waitFor();
    await shot(window, "research-settings");
    await window.evaluate((hash) => {
      globalThis.location.hash = hash;
    }, start);
    await window.getByRole("button", { name: Z.addSubject, exact: true }).first().waitFor();
  });

  await section("2-subjects", "两个课题：新建、点课题名直达主对话", async () => {
    await createSubject(SUBJECT);
    await createSubject(OTHER_SUBJECT);
    root = subjectRoot(SUBJECT);
    otherRoot = subjectRoot(OTHER_SUBJECT);
    fact("roots", [root, otherRoot]);
    expect(!NodeFS.existsSync(NodePath.join(root, ".git")), "新课题文件夹被建成了 Git 仓库。");
    await openSubject(SUBJECT);
    const first = page().url();
    await openSubject(OTHER_SUBJECT);
    await openSubject(SUBJECT);
    expect(page().url() === first, `再次点「${SUBJECT}」进入了另一个对话：${page().url()}`);
    const text = await bodyText();
    expect(!text.includes("项目"), "界面出现了「项目」。");
    expect(!text.includes("T3 Code"), "界面出现了 T3 Code。");
    fact("panelMenu", await panelMenu());
    const menu = (current!.facts.panelMenu as string[]).join(" | ");
    for (const hidden of ["终端", "改动", "拉取请求", "PR"])
      expect(!menu.includes(hidden), `右侧加号菜单里有「${hidden}」：${menu}`);
    for (const shown of ["文件", "论文", "摘记", "记忆", "浏览器"])
      expect(menu.includes(shown), `右侧加号菜单里没有「${shown}」：${menu}`);
    await closePanel();
    await shot(page(), "subject");
  });

  await section("3-claude", "通用对话（Claude）：写文件、读附件", async () => {
    await openSubject(SUBJECT);
    await chooseAgent("Claude");
    await send(
      "Claude",
      `在当前课题文件夹里新建文件 ${NOTES_FILE}，内容只有一行：SciOn-OK-1。写好后回答“完成”。`,
    );
    const written = NodePath.join(root, NOTES_FILE);
    expect(NodeFS.existsSync(written), `${written} 没有写出来。`);
    expect(NodeFS.readFileSync(written, "utf8").includes("SciOn-OK-1"), "文件内容不对。");
    const answer = await send(
      "Claude",
      `读一下 ${NOTES_FILE} 和我附上的文件，把两份文件的内容原样告诉我。`,
      { attach: attachment },
    );
    expect(answer.includes("SciOn-OK-1"), "回答里没有 notes/hello.txt 的内容。");
    expect(answer.includes("蓝鲸-42"), "回答里没有附件的内容。");
    await shot(page(), "claude-chat");
  });

  await section("4-papers", "论文：导入两篇、精读、记下来、引用后发送", async () => {
    const window = page();
    await importPaper(NodePath.join(papersDir, CONTROL));
    await importPaper(NodePath.join(papersDir, TREATED));
    await paperList();
    for (const title of [CONTROL, TREATED])
      await window
        .getByRole("button", { name: new RegExp(title) })
        .first()
        .waitFor();
    await shot(window, "papers");
    await openPaper(TREATED);
    await selectInPdf(2, TREATED_SENTENCE, "note");
    await window.getByText(Z.noteSaved, { exact: true }).waitFor();
    await shot(window, "pdf-note");
    await selectInPdf(2, TREATED_SENTENCE, "cite");
    await composer().getByRole("link", { name: Z.page2 }).waitFor();
    const answer = await send(
      "Claude",
      "用科研工具读这篇论文的第 2 页，核对上面引用的这句话是否原样出现在那一页。只回答“出现”或“没有出现”，再附上原句。",
    );
    expect(/出现/.test(answer) && answer.includes("0.3"), "回答没有核对这句引文。");
    const sent = window.locator('[data-message-role="user"]').last().getByRole("link", {
      name: Z.page2,
    });
    await sent.waitFor();
    await sent.click();
    fact("highlight", await waitForHighlight(TREATED_SENTENCE));
    await shot(window, "cited");
  });

  await section("5-explain", "精读：选段解释走旁支对话，出处能点回原文", async () => {
    const window = page();
    await openPaper(TREATED);
    const mainMessages = await window.locator('[data-message-role="user"]').count();
    expect(turns.length < maxTurns, "超出 --max-turns。");
    await selectInPdf(2, TREATED_SENTENCE, "explain");
    const side = window.getByTestId("side-thread-pane");
    await side.waitFor({ timeout: STEP_TIMEOUT_MS });
    const started = Date.now();
    turns.push({
      section: "5-explain",
      agent: "Claude（旁支）",
      prompt: "解释这段原文",
      seconds: 0,
    });
    const answer = await waitForTurn(side);
    turns[turns.length - 1]!.seconds = Math.round((Date.now() - started) / 1000);
    fact("explanation", answer.slice(0, 1500));
    const sources = side.getByRole("link", { name: Z.page2 });
    expect((await sources.count()) > 0, "旁支对话里没有“前往第 2 页”的出处。");
    // The explanation may also quote the other paper; its first source is the explained passage.
    await sources.first().click();
    await waitForHighlight(TREATED_SENTENCE);
    expect(
      (await window.locator('[data-message-role="user"]').count()) >= mainMessages,
      "解释把问题发进了主对话。",
    );
    await shot(window, "explain");
  });

  await section("6-notes", "摘记：原句和页码，点出处高亮原文", async () => {
    const window = page();
    await openTab(Z.notes);
    const article = window.getByRole("article").filter({ hasText: TREATED_SENTENCE }).first();
    await article.waitFor({ timeout: STEP_TIMEOUT_MS });
    fact("note", await article.innerText());
    await shot(window, "notes");
    await article
      .getByRole("button", { name: /第 2 页/ })
      .first()
      .click();
    await waitForHighlight(TREATED_SENTENCE);
  });

  await section("7-comparison", "对比表：agent 用工具保存，文件标签能打开", async () => {
    await closePanel();
    const answer = await send(
      "Claude",
      "请用科研工具 research_save_comparison 比较本课题的两篇论文，列为“信号漂移”和“样本量”，标题用“漂移对比”。引文必须是论文原句；原文没说的格子留空。保存后告诉我文件路径。",
    );
    const file = NodePath.join(root, COMPARISON);
    expect(NodeFS.existsSync(file), `${COMPARISON} 没有保存。回答：${answer.slice(0, 300)}`);
    const table = NodeFS.readFileSync(file, "utf8");
    fact("comparison", table);
    for (const part of ["0.3", "0.8", "原文未说明", "第 2 页"])
      expect(table.includes(part), `对比表缺少「${part}」。`);
    await openInFiles(COMPARISON);
    await page().getByRole("row").nth(2).waitFor({ timeout: STEP_TIMEOUT_MS });
    await shot(page(), "comparison");
  });

  await section("8-chart", "对比图表：在同一对话里显示", async () => {
    await closePanel();
    const before = await page().locator("iframe").count();
    await send(
      "Claude",
      "把 outputs/漂移对比.md 里两篇论文的信号漂移数值画成柱状图，用 html_render 工具直接显示在对话里。图上标出单位（%）和每个数值的出处（论文名和页码）。",
    );
    const frames = page().locator("iframe");
    fact("frames", await frames.count());
    expect((await frames.count()) > before, "对话里没有出现图。");
    await frames.last().scrollIntoViewIfNeeded();
    await NodeTimersPromises.setTimeout(2_000);
    await shot(page(), "chart");
  });

  await section("9-deliverable", "成品：写进 outputs，从回答里的文件标签打开", async () => {
    await send(
      "Claude",
      "写一份三句话的中文 Markdown 小结，标题是“重新校准后的漂移”，保存到 outputs/漂移小结.md，并在回答里给出这个文件的链接。",
    );
    const file = NodePath.join(root, SUMMARY);
    expect(NodeFS.existsSync(file), `${SUMMARY} 没有写出来。`);
    fact("summary", NodeFS.readFileSync(file, "utf8"));
    const chip = page()
      .locator('[data-message-role="assistant"] a.chat-markdown-file-link')
      .filter({ hasText: "漂移小结" })
      .last();
    await chip.waitFor({ timeout: STEP_TIMEOUT_MS });
    await chip.click();
    await page()
      .getByRole("heading", { name: /重新校准后的漂移/ })
      .first()
      .waitFor();
    await shot(page(), "deliverable");
  });

  await section("10-memory", "记忆：课题说明和一条术语，新回合里用上", async () => {
    await openTab(Z.memory);
    const window = page();
    const panel = window.getByRole("region", { name: Z.memory, exact: true });
    const description = panel.getByRole("textbox", { name: Z.description });
    await description.waitFor({ timeout: STEP_TIMEOUT_MS });
    await description.fill(`# ${SUBJECT}\n\n比较重新校准前后传感器的信号漂移。`);
    await panel.getByRole("button", { name: Z.save, exact: true }).click();
    await panel.getByRole("button", { name: Z.add, exact: true }).click();
    await panel.getByRole("textbox", { name: Z.memoryEntry }).fill(TERM);
    await panel.getByRole("button", { name: Z.save, exact: true }).click();
    await panel.getByRole("article").filter({ hasText: "零点漂移" }).waitFor();
    expect(
      NodeFS.readFileSync(NodePath.join(root, "subject.md"), "utf8").includes("信号漂移"),
      "课题说明没有写进 subject.md。",
    );
    await shot(window, "memory");
    await closePanel();
    const answer = await send("Claude", "ZD 在本课题里指什么？一句话回答，不要查文件。");
    expect(answer.includes("零点"), "回答没有用上记忆里的术语。");
  });

  await section("11-answer-note", "回答里选一句“记下来”，摘记标出来自回答", async () => {
    const window = page();
    const picked = await selectInAnswer(/[^\n]*零点[^\n]*/);
    fact("picked", picked);
    await window.getByRole("button", { name: Z.saveNote, exact: true }).click();
    await window.getByText(Z.noteSaved, { exact: true }).waitFor();
    await openTab(Z.notes);
    const fromAnswer = window.getByRole("link", { name: /的回答$/ });
    await fromAnswer.first().waitFor({ timeout: STEP_TIMEOUT_MS });
    fact("answerLink", await fromAnswer.first().innerText());
    await shot(window, "answer-note");
    await closePanel();
  });

  await section("12-web", "网页标注：点选一段，发给 agent，回答带原句和网址", async () => {
    const window = page();
    await openTab(Z.browser);
    const bar = window.getByRole("textbox", { name: Z.addressBar });
    await bar.fill(pageUrl);
    await bar.press("Enter");
    const guest = await guestAt(desk!, pageUrl);
    await guest.locator("#finding").waitFor({ timeout: STEP_TIMEOUT_MS });
    await window.getByRole("button", { name: Z.annotate, exact: true }).click();
    const box = await guest.locator("#finding").boundingBox();
    expect(box, "测试网页上找不到那段话。");
    await NodeTimersPromises.setTimeout(1_000);
    await guest.mouse.click(box.x + 30, box.y + box.height / 2);
    await NodeTimersPromises.setTimeout(800);
    const comment = "引用这段话并给出网址";
    await guest.keyboard.type(comment);
    await guest.keyboard.press("Enter");
    await window
      .getByRole("button", { name: Z.chip(comment) })
      .first()
      .waitFor();
    await shot(window, "web-draft");
    const answer = await send("Claude", "", { asked: "引用这段话并给出网址" });
    expect(answer.includes(WEB_SENTENCE), "回答没有引用网页上的那句话。");
    expect(
      answer.includes(pageUrl) || answer.includes(`127.0.0.1:${address.port}`),
      "回答没有网址。",
    );
  });

  await section("13-codex", "换课题、换 Codex：写文件、同一份 PDF 只存一份、读页", async () => {
    await openSubject(OTHER_SUBJECT);
    const window = page();
    await paperList();
    const listed = await window.getByRole("button", { name: new RegExp(CONTROL) }).count();
    expect(listed === 0, `「${OTHER_SUBJECT}」的论文列表里出现了另一个课题的论文。`);
    await importPaper(NodePath.join(papersDir, TREATED));
    const library = NodePath.join(home, "userdata/papers");
    const stored = NodeFS.readdirSync(library, { recursive: true }).filter((name) =>
      String(name).toLowerCase().endsWith(".pdf"),
    );
    fact("libraryFiles", stored);
    expect(stored.length === 2, `论文库里有 ${stored.length} 份 PDF，应只有 2 份。`);
    await closePanel();
    await chooseAgent("Codex");
    await send(
      "Codex",
      `在当前课题文件夹里新建文件 ${CODEX_FILE}，内容只有一行：SciOn-OK-2。写好后回答“完成”。`,
    );
    const written = NodePath.join(otherRoot, CODEX_FILE);
    expect(NodeFS.existsSync(written), `${written} 没有写出来。`);
    const answer = await send(
      "Codex",
      `读一下 ${CODEX_FILE}，再用科研工具读本课题那篇论文的第 2 页。告诉我文件内容和那一页的原句。`,
    );
    expect(answer.includes("SciOn-OK-2"), "Codex 的回答里没有文件内容。");
    expect(answer.includes("0.3"), "Codex 没有读到论文第 2 页。");
    await shot(window, "codex");
  });

  await section("14-reopen", "完全退出后重开：材料都在，还能接着问", async () => {
    await quit(desk!);
    desk = await scratch.launch();
    main = await mainWindow(desk);
    await openSubject(SUBJECT);
    const window = page();
    // The conversation opens on its latest answer, the one about the web page.
    const last = window.locator('[data-message-role="assistant"]').last();
    await last.waitFor({ timeout: STEP_TIMEOUT_MS });
    expect((await last.innerText()).includes(WEB_SENTENCE), "重开后最近的回答不见了。");
    await openTab(Z.notes);
    expect((await window.getByRole("article").count()) >= 2, "重开后摘记少了。");
    await window
      .getByRole("article")
      .filter({ hasText: TREATED_SENTENCE })
      .first()
      .getByRole("button", { name: /第 2 页/ })
      .first()
      .click();
    await waitForHighlight(TREATED_SENTENCE);
    await openTab(Z.memory);
    await window.getByRole("article").filter({ hasText: "零点漂移" }).waitFor();
    await openInFiles(SUMMARY);
    await window
      .getByRole("heading", { name: /重新校准后的漂移/ })
      .first()
      .waitFor();
    await closePanel();
    await window
      .getByRole("button", { name: Z.chip("引用这段话并给出网址") })
      .first()
      .waitFor({ timeout: STEP_TIMEOUT_MS });
    await shot(window, "reopened");
    const answer = await send("Claude", "接着刚才的内容：那份小结的文件名是什么？只回答文件名。");
    expect(answer.includes("漂移小结"), "重开后接着问，agent 不记得前文。");
  });

  await section("15-no-agent", "断开 agent 后重开：已保存的材料照样能看", async () => {
    await quit(desk!);
    // The server reads PATH again from the Windows account, so only a command path that does not
    // exist keeps the agents from starting.
    const serverSettings = NodePath.join(home, "userdata/settings.json");
    const saved = NodeFS.existsSync(serverSettings)
      ? JSON.parse(NodeFS.readFileSync(serverSettings, "utf8"))
      : {};
    const missing = NodePath.join(home, "no-agent");
    NodeFS.writeFileSync(
      serverSettings,
      JSON.stringify({
        ...saved,
        providerInstances: {
          ...saved.providerInstances,
          claudeAgent: {
            driver: "claudeAgent",
            config: { binaryPath: NodePath.join(missing, "claude.exe") },
          },
          codex: { driver: "codex", config: { binaryPath: NodePath.join(missing, "codex.exe") } },
        },
      }),
    );
    desk = await scratch.launch();
    main = await mainWindow(desk);
    await openSubject(SUBJECT);
    const window = page();
    expect(
      !(await window.getByText(Z.openSubjectFailed).isVisible()),
      "重开时弹出了打开课题失败。",
    );
    const notice = window.getByRole("alert").filter({ hasText: /Claude|Codex/ });
    await notice.first().waitFor({ timeout: STEP_TIMEOUT_MS });
    fact("agentNotice", await notice.first().innerText());
    expect(
      /找不到 (Claude|Codex) 的命令/.test(await notice.first().innerText()),
      "agent 不可用的提示不是中文。",
    );
    await shot(window, "no-agent");
    await openPaper(TREATED);
    await selectInPdf(2, TREATED_SENTENCE);
    await openTab(Z.notes);
    expect((await window.getByRole("article").count()) >= 2, "断开后摘记看不到。");
    await openInFiles(COMPARISON);
    await window.getByRole("row").nth(2).waitFor({ timeout: STEP_TIMEOUT_MS });
    await openInFiles(SUMMARY);
    await window
      .getByRole("heading", { name: /重新校准后的漂移/ })
      .first()
      .waitFor();
    await shot(window, "no-agent-materials");
  });
} catch (error) {
  console.error("The walk stopped:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  if (desk) await quit(desk).catch(() => {});
  site.close();
  writeRecord();
  const logs = NodePath.join(home, "userdata/logs");
  if (NodeFS.existsSync(logs))
    NodeFS.cpSync(logs, NodePath.join(artifactsDir, "logs"), { recursive: true });
  const failed = checks.filter((check) => !check.ok);
  console.log(
    `\n${checks.length - failed.length}/${checks.length} sections passed; ${turns.length} agent turns (${turns
      .map((turn) => turn.agent)
      .join(", ")}).`,
  );
  if (failed.length) process.exitCode = 1;
  if (values.keep) console.log(`Home kept at ${scratch.profile}`);
  else scratch.remove();
}
