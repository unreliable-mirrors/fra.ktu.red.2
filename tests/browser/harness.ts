// One browser without a window and one server for the built site in dist/, shared by all tests.
// Everything goes through what a user has: buttons, files, the clipboard and downloads.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import JSZip from "jszip";
import puppeteer, { type Browser, type BrowserContext, type ElementHandle, type Page } from "puppeteer-core";

const ROOT = join(import.meta.dir, "..", "..");
const DIST = join(ROOT, "dist");
export const FIXTURES = join(import.meta.dir, "fixtures");
const TIMEOUT = 30_000;

const BROWSERS = [
  process.env.BROWSER_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
];

/** Runs the tests in this Firefox instead, and with a graphics card. */
const FIREFOX = process.env.TEST_FIREFOX;
export const isFirefox = !!FIREFOX;

/** The cameras that the browser pretends to have. */
export const CAMERAS = isFirefox ? ["Default Video Device"] : ["fake_device_0", "fake_device_1"];

// The page asks these for fonts. They get an empty answer, so that no test needs the network.
const FONT_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com", "use.typekit.net"];

export type Scene = {
  name: string;
  width: number;
  height: number;
  duration: number;
  /** Older files lack it. */
  trailFade?: number;
  layers: any[];
  shaders: any[];
  modulators: any[];
  signals: string[];
  assets: Record<string, string>;
  counter: number;
};

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;
let temporary: string;
/** The downloads of Firefox that a test has already got. */
const taken = new Set<string>();

function newestChange(path: string): number {
  if (!statSync(path).isDirectory()) return statSync(path).mtimeMs;
  return Math.max(...readdirSync(path).map((name) => newestChange(join(path, name))));
}

export async function start() {
  const built = join(DIST, "index.html");
  if (!existsSync(built)) throw new Error("There is no dist/: run `bun run build` first.");
  const sources = ["src", "public", "index.html", "package.json"].map((name) => join(ROOT, name));
  if (Math.max(...sources.map(newestChange)) > statSync(built).mtimeMs) {
    throw new Error("dist/ is older than the source: run `bun run build` first.");
  }
  const executablePath = [FIREFOX, ...BROWSERS].find((path) => path && existsSync(path));
  if (!executablePath) throw new Error("No Chrome or Edge found: set BROWSER_PATH.");
  if (FIREFOX && executablePath !== FIREFOX) throw new Error(`TEST_FIREFOX: there is no ${FIREFOX}.`);

  temporary = mkdtempSync(join(tmpdir(), "fraktured-browser-"));
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const path = decodeURIComponent(new URL(request.url).pathname);
      const file = Bun.file(join(DIST, path.endsWith("/") ? path + "index.html" : path));
      return (await file.exists()) ? new Response(file) : new Response("Not found", { status: 404 });
    },
  });
  browser = await (isFirefox ? startFirefox(executablePath) : startChrome(executablePath));
}

const startChrome = (executablePath: string) =>
  puppeteer.launch({
    executablePath,
    headless: true,
    // So that a stuck call says which one it was, before its test runs out of time.
    protocolTimeout: 30_000,
    args: [
      "--enable-unsafe-swiftshader",
      "--use-angle=swiftshader",
      "--autoplay-policy=no-user-gesture-required",
      // Two cameras that the browser pretends to have. A page still needs access: see allowCamera.
      "--use-fake-device-for-media-stream=device-count=2",
      ...(process.env.CI ? ["--no-sandbox"] : []),
    ],
  });

async function startFirefox(executablePath: string): Promise<Browser> {
  const firefox = await puppeteer.launch({
    browser: "firefox",
    executablePath,
    headless: true,
    protocolTimeout: 30_000,
    extraPrefsFirefox: {
      // Instead of the real camera, one of the size that the editor asks for. It has no other.
      "media.navigator.streams.fake": true,
      "media.navigator.video.default_width": 1920,
      "media.navigator.video.default_height": 1080,
      "media.navigator.permission.disabled": true,
      "media.autoplay.default": 0,
      // Tests run beside each other, and windows that aren't in front would draw once per second.
      "widget.windows.window_occlusion_tracking.enabled": false,
    },
  });
  // What Firefox says that it uses. No test may turn on the real camera.
  const args = firefox.process()!.spawnargs;
  const used = join(args[args.indexOf("--profile") + 1]!, "prefs.js");
  if (!existsSync(used) || !readFileSync(used, "utf8").includes('"media.navigator.streams.fake", true')) {
    await firefox.close();
    throw new Error("Firefox would use the real camera.");
  }
  return firefox;
}

export async function stop() {
  await browser?.close();
  await server?.stop(true);
  if (temporary) rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/** Runs in the page before the editor. */
function prepare() {
  // The editor logs a lot in each frame, and sending that here takes longer than everything else.
  console.log = console.trace = () => {};

  // Notes the size of each picture that reaches the graphics card.
  const seen: string[] = ((window as any).picturesDrawn = []);
  for (const name of ["texImage2D", "texSubImage2D"] as const) {
    const original = WebGL2RenderingContext.prototype[name] as Function;
    (WebGL2RenderingContext.prototype as any)[name] = function (...args: any[]) {
      const source = args.at(-1);
      if (source instanceof ImageBitmap || source instanceof HTMLImageElement) {
        seen.push(`${source.width}x${source.height}`);
      }
      return original.apply(this, args);
    };
  }

  (window as any).drawCalls = 0;
  for (const name of ["drawElements", "drawArrays"] as const) {
    const original = WebGL2RenderingContext.prototype[name] as Function;
    (WebGL2RenderingContext.prototype as any)[name] = function (...args: any[]) {
      (window as any).drawCalls++;
      return original.apply(this, args);
    };
  }
}

/** Width and height from the header of a PNG in a data URL. */
function pngSize(dataUrl: string): string {
  const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}

export type Picture = {
  width: number;
  height: number;
  at(x: number, y: number): number[];
  /** How many different colours it has. */
  colours(): number;
  /** The share of pixels that differ by more than rounding. */
  differs(other: Picture): number;
  /** The same with the colour and alpha as the file has them, not over black. */
  raw(x: number, y: number): number[];
};

export class Editor {
  /** Errors and exceptions in the page. A test ends by checking that this is empty. */
  errors: string[] = [];
  private constructor(
    readonly page: Page,
    /** Where Firefox puts what this visitor downloads. */
    private readonly downloads: string,
  ) {}

  /** As a visitor of its own. */
  static async open(): Promise<Editor> {
    const downloadPath = mkdtempSync(join(temporary, "downloads-"));
    const options = isFirefox ? { downloadBehavior: { policy: "allow" as const, downloadPath } } : {};
    return Editor.openIn(await browser.createBrowserContext(options), downloadPath);
  }

  /** For the same visitor. */
  anotherTab(): Promise<Editor> {
    return Editor.openIn(this.page.browserContext(), this.downloads);
  }

  private static async openIn(context: BrowserContext, downloads: string): Promise<Editor> {
    const page = await context.newPage(isFirefox ? { type: "window" } : undefined);
    page.setDefaultTimeout(TIMEOUT);
    await page.setViewport({ width: 1500, height: 1150 });
    const editor = new Editor(page, downloads);
    editor.listen();
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.origin === server.url.origin || !url.protocol.startsWith("http")) return void request.continue();
      if (!FONT_HOSTS.includes(url.hostname)) editor.errors.push(`Request to ${request.url()}`);
      void request.respond({ status: 200, contentType: "text/css", body: "" });
    });
    await page.evaluateOnNewDocument(prepare);
    await editor.load();
    return editor;
  }

  /** Opens the site, as a new visit or after closing the tab. */
  async load() {
    await this.page.goto(server.url.href);
    await this.page.waitForSelector(".red-viewer canvas");
  }

  private listen() {
    this.page.on("pageerror", (error) => this.errors.push(String((error as Error)?.message ?? error)));
    this.page.on("console", (message) => {
      const warning = message.type() === "warn" && /pixi|webgl|shader/i.test(message.text());
      // Reading a picture back is slow for the graphics card, and the driver says so.
      if (message.type() !== "error" && (!warning || message.text().includes("GPU stall due to ReadPixels"))) return;
      // The site has no favicon.
      if (message.location().url === new URL("/favicon.ico", server.url).href) return;
      this.errors.push(message.text());
    });
  }

  /** Closes the tab only: Edge sometimes crashes when a context that downloaded something is closed. */
  async close() {
    await this.page.close();
  }

  /** As when the user has allowed the camera, or refused it. */
  async allowCamera(allowed = true) {
    await this.page.browserContext().overridePermissions(server.url.origin, allowed ? ["camera"] : []);
  }

  /**
   * The browser's cameras give 640 by 480, also after a reload, whatever the editor asks for. For tests that export or record:
   * without a graphics card, an export takes three times as long beside a camera of 1920 by 1080 (#102).
   */
  async useSmallCameras() {
    const limit = () => {
      const devices = navigator.mediaDevices;
      const original = devices.getUserMedia;
      devices.getUserMedia = function (constraints) {
        const video = Object.assign({}, constraints?.video, { width: { ideal: 640 }, height: { ideal: 480 } });
        return original.call(this, { ...constraints, video });
      };
    };
    await this.page.evaluate(limit);
    await this.page.evaluateOnNewDocument(limit);
  }

  /** Clicks the button with exactly this text, with the mouse. */
  async click(text: string, inside = "#uiContainer") {
    const button = await this.page.waitForFunction(
      (text, inside) =>
        [...document.querySelectorAll<HTMLElement>(`${inside} button`)].find(
          (button) => button.textContent?.trim() === text && button.checkVisibility(),
        ),
      {},
      text,
      inside,
    );
    await (button as ElementHandle<HTMLElement>).click();
  }

  async frames(count = 2) {
    await this.page.evaluate(async (count) => {
      for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
    }, count);
  }

  /** How often the graphics card was told to draw something since the last call. */
  drawCalls(): Promise<number> {
    return this.page.evaluate(() => {
      const { drawCalls } = window as any;
      (window as any).drawCalls = 0;
      return drawCalls;
    });
  }

  history(): Promise<string[]> {
    return this.page.$$eval(".history-item.undo", (items) => items.map((item) => item.textContent!));
  }

  signals(): Promise<string[]> {
    return this.page.$$eval("signal-item .title", (items) => items.map((item) => item.textContent!));
  }

  layers(): Promise<string[]> {
    return this.page.$$eval("layer-item > .layerItem > .header .title", (items) => items.map((item) => item.textContent!));
  }

  /** Types into a field of File Info. */
  async setInfo(field: "Name" | "Width" | "Height" | "Duration" | "Trail fade", value: string | number) {
    await this.page.$$eval(
      "#file-info-panel > div",
      (rows, field, value) => {
        const input = rows.find((row) => row.textContent?.startsWith(field))!.querySelector("input")!;
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      },
      field,
      String(value),
    );
  }

  /** Types into a setting of the selected layer, shader or modulator. */
  async set(panel: string, field: string, value: string) {
    await this.page.$$eval(
      `${panel} .settings > div`,
      (rows, field, value) => {
        const row = rows.find((row) => row.firstElementChild?.textContent?.trim() === field + ":")!;
        const input = row.querySelector("input")!;
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      },
      field,
      value,
    );
  }

  /** Chooses an option of a setting of the selected layer, shader or modulator. */
  async choose(panel: string, field: string, option: string) {
    await this.page.waitForFunction(
      (panel, field, option) => {
        const row = [...document.querySelectorAll(`${panel} .settings > div`)].find(
          (row) => row.firstElementChild?.textContent?.trim() === field + ":",
        );
        const select = row?.querySelector("select");
        const choice = [...(select?.options ?? [])].find((choice) => choice.textContent === option);
        if (!select || !choice) return false;
        select.value = choice.value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      },
      {},
      panel,
      field,
      option,
    );
  }

  /** Open File, and Continue where the editor asks. Waits for the name of the scene, unless `name` is null. */
  async openFile(content: string, name: string | null = JSON.parse(content).name) {
    const path = join(temporary, `${crypto.randomUUID()}.red`);
    writeFileSync(path, content);
    const chooser = this.page.waitForFileChooser();
    await this.click("Open File");
    if (await this.page.$("open-state-button .confirm-modal-overlay:not(.hidden)")) {
      await this.click("Continue", "open-state-button");
    }
    await (await chooser).accept([path]);
    if (name === null) return;
    await this.page.waitForFunction(
      (name) => document.querySelector<HTMLInputElement>("#file-info-panel input")?.value === name,
      {},
      name,
    );
  }

  async newFile() {
    await this.click("New File");
    if (await this.page.$("new-state-button .confirm-modal-overlay:not(.hidden)")) {
      await this.click("Continue", "new-state-button");
    }
  }

  /** Waits until every picture that a visible layer of the scene uses was drawn. */
  async picturesDrawn(scene: Scene) {
    const sizes = scene.layers
      .filter((layer) => layer.visible && layer.imageHash)
      .map((layer) => pngSize(scene.assets[layer.imageHash]!));
    await this.pictureDrawn(...sizes);
  }

  async pictureDrawn(...sizes: string[]) {
    await this.page.waitForFunction(
      (sizes) => sizes.every((size) => (window as any).picturesDrawn.includes(size)),
      {},
      sizes,
    );
    await this.frames();
  }

  /** Pastes a picture with a gradient and strong colours, as Ctrl+V does. With `noise` it is one that compresses badly. */
  async pastePicture(width: number, height: number, noise = false) {
    await this.page.evaluate(
      async (width, height, noise) => {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d")!;
        const gradient = context.createLinearGradient(0, 0, width, 0);
        gradient.addColorStop(0, "black");
        gradient.addColorStop(1, "white");
        context.fillStyle = gradient;
        context.fillRect(0, 0, width, height);
        ["red", "lime", "blue", "yellow"].forEach((colour, i) => {
          context.fillStyle = colour;
          context.beginPath();
          context.arc(width / 2, (height / 4) * (i + 0.5), width / 7, 0, 7);
          context.fill();
        });
        if (noise) {
          const image = context.getImageData(0, 0, width, height);
          image.data.forEach((_, i) => i % 4 < 3 && (image.data[i] = Math.random() * 256));
          context.putImageData(image, 0, 0);
        }
        const blob: Blob = await new Promise((resolve) => canvas.toBlob((blob) => resolve(blob!)));
        const data = new DataTransfer();
        data.items.add(new File([blob], "picture.png", { type: blob.type }));
        const event = new ClipboardEvent("paste", { clipboardData: data });
        // Firefox leaves the files out of an event that a page makes.
        if (!event.clipboardData!.files.length) Object.defineProperty(event, "clipboardData", { value: data });
        document.dispatchEvent(event);
      },
      width,
      height,
      noise,
    );
    await this.pictureDrawn(`${width}x${height}`);
  }

  /** The finished download that `action` starts. */
  private async download(action: () => Promise<void>): Promise<{ name: string; content: Buffer }> {
    if (isFirefox) return this.downloadInFirefox(action);
    const session = await this.page.createCDPSession();
    try {
      const finished = new Promise<{ name: string; content: Buffer }>((resolve, reject) => {
        let name = "";
        session.on("Browser.downloadWillBegin", (event) => (name = event.suggestedFilename));
        session.on("Browser.downloadProgress", (event) => {
          if (event.state === "completed") resolve({ name, content: readFileSync(join(temporary, event.guid)) });
          if (event.state === "canceled") reject(new Error(`The download of ${name} was cancelled.`));
        });
        setTimeout(() => reject(new Error("Nothing was downloaded.")), TIMEOUT).unref();
      });
      finished.catch(() => {});
      await session.send("Browser.setDownloadBehavior", {
        behavior: "allowAndName",
        browserContextId: this.page.browserContext().id,
        downloadPath: temporary,
        eventsEnabled: true,
      });
      await action();
      return await finished;
    } finally {
      await session.detach();
    }
  }

  private async downloadInFirefox(action: () => Promise<void>): Promise<{ name: string; content: Buffer }> {
    await action();
    // The files stay, as Firefox still notes something in them when they are whole.
    const newOnes = () => readdirSync(this.downloads).filter((name) => !taken.has(join(this.downloads, name)));
    let names: string[] = [];
    let before = "";
    for (const giveUpAt = Date.now() + TIMEOUT; Date.now() < giveUpAt; await Bun.sleep(50)) {
      names = newOnes();
      const path = join(this.downloads, names[0] ?? "");
      const now = `${names.join("/")} ${statSync(path, { throwIfNoEntry: false })?.size}`;
      const isStill = now === before;
      before = now;
      // Until it is whole, it is empty, has another name, or has a neighbour that ends with ".part".
      if (!isStill || names.length !== 1 || names[0]!.endsWith(".part") || now.endsWith(" 0")) continue;
      taken.add(path);
      // The second one of the same name gets a number.
      return { name: names[0]!.replace(/\(\d+\)(?=\.\w+$)/, ""), content: readFileSync(path) };
    }
    throw new Error(`Nothing was downloaded: ${names.join() || "no file"}.`);
  }

  async save(): Promise<{ name: string; text: string; scene: Scene }> {
    const { name, content } = await this.download(() => this.click("Save File"));
    const text = content.toString("utf8");
    return { name, text, scene: JSON.parse(text) };
  }

  async stopPlayback() {
    await this.page.click("#stop");
    await this.frames();
  }

  /** What the preview shows now. */
  async preview(): Promise<Picture> {
    return this.pixels(
      await this.page.$eval(".red-viewer canvas", (canvas) => (canvas as HTMLCanvasElement).toDataURL()),
    );
  }

  /** Waits until the overlay of an export is gone, and the preview goes on. */
  async exportEnded() {
    await this.page.waitForSelector(".export-overlay:not(.hidden)", { hidden: true });
    await this.frames();
  }

  async exportSequence(): Promise<Picture[]> {
    const { content } = await this.download(() => this.click("Export Sequence"));
    await this.exportEnded();
    const files = Object.values((await JSZip.loadAsync(content)).files).sort((a, b) => (a.name < b.name ? -1 : 1));
    const pictures: Picture[] = [];
    for (const file of files) pictures.push(await this.pixels("data:image/png;base64," + (await file.async("base64"))));
    return pictures;
  }

  /** The first, middle and last frame, and how many there are. */
  async exportGif(): Promise<{ count: number; pictures: Picture[] }> {
    const { content } = await this.download(() => this.click("Export GIF"));
    await this.exportEnded();
    const { count, urls } = await this.page.evaluate(async (base64) => {
      const data = await (await fetch("data:image/gif;base64," + base64)).arrayBuffer();
      const decoder = new (window as any).ImageDecoder({ data, type: "image/gif" });
      await Promise.all([decoder.completed, decoder.tracks.ready]);
      const count: number = decoder.tracks.selectedTrack.frameCount;
      const urls: string[] = [];
      for (const frameIndex of [0, count >> 1, count - 1]) {
        const { image } = await decoder.decode({ frameIndex });
        const canvas = document.createElement("canvas");
        canvas.width = image.displayWidth;
        canvas.height = image.displayHeight;
        canvas.getContext("2d")!.drawImage(image, 0, 0);
        image.close();
        urls.push(canvas.toDataURL());
      }
      return { count, urls };
    }, content.toString("base64"));
    const pictures: Picture[] = [];
    for (const url of urls) pictures.push(await this.pixels(url));
    return { count, pictures };
  }

  /** Encoded frame by frame, at these times in seconds. After its end, that is its last frame. */
  async exportVideo(...times: number[]): Promise<Picture[]> {
    return (await this.playVideo(await this.videoFile(), ...times)).pictures;
  }

  /** The same from a browser that can't encode frame by frame, so it is recorded while the scene plays. */
  async recordVideo(...times: number[]): Promise<Picture[]> {
    await this.page.evaluate(() => {
      (window as any).originalEncoder = VideoEncoder;
      (window as any).VideoEncoder = undefined;
    });
    const file = await this.videoFile();
    await this.page.evaluate(() => ((window as any).VideoEncoder = (window as any).originalEncoder));
    return (await this.playVideo(file, ...times)).pictures;
  }

  async videoFile(): Promise<{ name: string; content: Buffer }> {
    const file = await this.download(() => this.click("Export Video"));
    await this.exportEnded();
    return file;
  }

  /** What the browser shows of a video at these times. */
  async playVideo(
    { name, content }: { name: string; content: Buffer },
    ...times: number[]
  ): Promise<{ duration: number; pictures: Picture[] }> {
    const type = name.endsWith(".mp4") ? "video/mp4" : "video/webm";
    const { duration, urls } = await this.page.evaluate(
      async (base64, type, times, isFirefox) => {
        let duration = 0;
        const url = URL.createObjectURL(await (await fetch(`data:${type};base64,${base64}`)).blob());
        const urls: string[] = [];
        for (const time of times) {
          const video = document.createElement("video");
          video.muted = true;
          video.src = url;
          await new Promise((resolve, reject) => {
            video.oncanplaythrough = resolve;
            video.onerror = () => reject(new Error("The video can't be played."));
          });
          ({ duration } = video);
          await new Promise((resolve) => {
            video.onseeked = resolve;
            // At the very end, less than a thousandth after the last picture, Firefox can show the first one.
            video.currentTime = isFirefox ? Math.min(time, duration - 0.005) : time;
          });
          const canvas = document.createElement("canvas");
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const context = canvas.getContext("2d")!;
          // The place can be found before its picture is there. Until then this draws nothing, not even black.
          for (let i = 0; i < 100; i++) {
            context.drawImage(video, 0, 0);
            if (context.getImageData(0, 0, 1, 1).data[3]) break;
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          if (!context.getImageData(0, 0, 1, 1).data[3]) throw new Error(`The video shows nothing at ${time} s.`);
          urls.push(canvas.toDataURL());
        }
        return { duration, urls };
      },
      content.toString("base64"),
      type,
      times,
      isFirefox,
    );
    const pictures: Picture[] = [];
    for (const url of urls) pictures.push(await this.pixels(url));
    return { duration, pictures };
  }

  /** From now on frames are drawn only by `pass`. */
  async takeOverClock() {
    await this.page.evaluate(() => {
      let now = 0;
      let waiting: FrameRequestCallback[] = [];
      window.requestAnimationFrame = (callback) => waiting.push(callback);
      (window as any).waiting = () => waiting;
      (window as any).pass = (ms: number) => {
        now = Math.max(now || performance.now(), now) + ms;
        for (const callback of waiting.splice(0)) callback(now);
      };
    });
    // The last one that the browser was asked for.
    await this.page.waitForFunction(() => (window as any).waiting().length > 0, { polling: 50 });
    await this.pass(1, 1);
  }

  /** So much time, on a screen that shows so many frames per second. */
  async pass(ms: number, framesPerSecond: number) {
    await this.page.evaluate(
      (ms, count) => {
        for (let i = 0; i < count; i++) (window as any).pass(ms / count);
      },
      ms,
      Math.round((ms * framesPerSecond) / 1000) || 1,
    );
  }

  /** With `seen`: what the preview showed at the click, as half-transparent parts build up all the time. */
  async exportFrame(): Promise<Picture & { name: string; seen: Picture }> {
    await this.page.$eval("export-frame-button button", (button) =>
      button.addEventListener(
        "click",
        () => ((window as any).seen = document.querySelector<HTMLCanvasElement>(".red-viewer canvas")!.toDataURL()),
        { once: true, capture: true },
      ),
    );
    const { name, content } = await this.download(() => this.click("Export Frame"));
    const seen = await this.pixels(await this.page.evaluate(() => (window as any).seen));
    return { name, seen, ...(await this.pixels("data:image/png;base64," + content.toString("base64"))) };
  }

  /** The colours over black, as the preview is black where an exported picture is transparent. */
  private async pixels(dataUrl: string): Promise<Picture> {
    const { width, height, base64, base64Raw } = await this.page.evaluate(async (dataUrl) => {
      const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d")!;
      context.fillRect(0, 0, bitmap.width, bitmap.height);
      context.drawImage(bitmap, 0, 0);
      const encode = ({ data }: ImageData) => {
        let text = "";
        for (let i = 0; i < data.length; i += 8192) text += String.fromCharCode(...data.subarray(i, i + 8192));
        return btoa(text);
      };
      const base64 = encode(context.getImageData(0, 0, bitmap.width, bitmap.height));
      context.clearRect(0, 0, bitmap.width, bitmap.height);
      context.drawImage(bitmap, 0, 0);
      const base64Raw = encode(context.getImageData(0, 0, bitmap.width, bitmap.height));
      return { width: bitmap.width, height: bitmap.height, base64, base64Raw };
    }, dataUrl);
    const data = Buffer.from(base64, "base64");
    const dataRaw = Buffer.from(base64Raw, "base64");
    const read = (data: Buffer, x: number, y: number) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
    const at = (x: number, y: number) => read(data, x, y);
    return {
      width,
      height,
      at,
      raw: (x, y) => read(dataRaw, x, y),
      colours: () => new Set(new Uint32Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length))).size,
      differs(other) {
        let count = 0;
        for (let i = 0; i < width * height; i++) {
          const a = at(i % width, Math.floor(i / width));
          const b = other.at(i % width, Math.floor(i / width));
          if (a.some((value, channel) => Math.abs(value - b[channel]!) > 2)) count++;
        }
        return count / (width * height);
      },
    };
  }
}
