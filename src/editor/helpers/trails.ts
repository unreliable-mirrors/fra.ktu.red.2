import {
  type Application,
  Container,
  Graphics,
  RenderTexture,
  Sprite,
  Texture,
  type Ticker,
  UPDATE_PRIORITY,
} from "pixi.js";
import { DataStore, EventDispatcher } from "fra.ktu.red-component";

/** So often a drawing stays, in the preview and in exports, whatever the screen does. */
export const FRAME_RATE = 30;
const STEP_MS = 1000 / FRAME_RATE;
/** Times are sums of fractions, and one that is a hair too small must not miss its step. */
const ROUNDING_MS = 0.01;
/** After a pause, such as in a tab that wasn't shown, no more than this is caught up with. */
const MOST_STEPS = FRAME_RATE;

const TRANSPARENT = [0, 0, 0, 0] as [number, number, number, number];

/**
 * The scene, drawn over what was drawn before (ADR 0007). Time goes in steps of 1/30 second. The first drawing
 * of a step stays, once the step is over. Those between two steps only replace each other on the screen, so
 * that it moves as smoothly as it can.
 */
class Trails {
  /** To be drawn wherever the picture is needed. Transparent where nothing was drawn. */
  readonly picture = new Container();
  /**
   * Never smaller than the scene was since the last `clear`, so that a smaller size hides trails and doesn't
   * lose them: the size is typed digit by digit, and can be undone.
   */
  private kept: RenderTexture;
  /** What is drawn into in turn. The second is only made for a screen that is faster than the steps. */
  private readonly drawings: RenderTexture[] = [];
  /** One of these. It lies over what is kept. */
  private newest: RenderTexture | null = null;
  /** One of these too: the first of this step, often the newest as well. */
  private staying: RenderTexture | null = null;
  private readonly keptSprite: Sprite;
  private readonly newestSprite = new Sprite();
  /** What `endSteps` draws. */
  private readonly stayingAlone = new Container();
  private readonly stayingSprite = new Sprite();
  private readonly nothing = new Container();

  constructor(private readonly application: Application) {
    this.kept = this.createTexture();
    this.keptSprite = new Sprite(this.kept);
    this.picture.addChild(this.keptSprite, this.newestSprite);
    this.stayingAlone.addChild(this.stayingSprite);
  }

  get isEmpty(): boolean {
    return !this.newest;
  }

  /** Draws the scene as it stands, in place of the newest drawing. */
  draw(): void {
    this.newest = this.getDrawing();
    this.staying ??= this.newest;
    for (const frame of selectionFrames()) frame.renderable = false;
    this.application.renderer.render({
      container: this.application.stage,
      target: this.newest,
      clear: true,
      clearColor: TRANSPARENT,
    });
    this.newestSprite.texture = this.newest;
  }

  /** So many steps are over: their drawing stays, once for each. */
  endSteps(count: number): void {
    if (!this.staying || count < 1) return;
    this.stayingSprite.texture = this.staying;
    for (let i = 0; i < count; i++) {
      this.application.renderer.render({
        container: this.stayingAlone,
        target: this.kept,
        clear: false,
      });
    }
    this.staying = null;
  }

  clear(): void {
    this.newest = this.staying = null;
    this.newestSprite.texture = Texture.EMPTY;
    const { width, height } = this.sceneSize();
    if (this.kept.width === width && this.kept.height === height) {
      this.empty(this.kept);
    } else {
      this.replaceKept(this.createTexture());
    }
  }

  /** As a picture file has it: transparent where nothing was drawn. */
  toCanvas(): HTMLCanvasElement {
    const { renderer } = this.application;
    const texture = this.createTexture();
    renderer.render({
      container: this.picture,
      target: texture,
      clear: true,
      clearColor: TRANSPARENT,
    });
    const { pixels, width, height } = renderer.extract.pixels(texture);
    texture.destroy(true);
    const image = new ImageData(width, height);
    image.data.set(pixels);
    divideByAlpha(image.data);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.putImageData(image, 0, 0);
    return canvas;
  }

  destroy(): void {
    this.picture.destroy({ children: true });
    this.stayingAlone.destroy({ children: true });
    this.nothing.destroy();
    this.kept.destroy(true);
    for (const drawing of this.drawings) drawing.destroy(true);
  }

  /** In the size of the scene, as is then what is kept. */
  private getDrawing(): RenderTexture {
    const { width, height } = this.sceneSize();
    if (this.kept.width < width || this.kept.height < height) {
      this.growKept(width, height);
    }
    const index = this.drawings[0] === this.staying && this.staying ? 1 : 0;
    const drawing = this.drawings[index];
    if (drawing?.width === width && drawing.height === height) return drawing;
    drawing?.destroy(true);
    return (this.drawings[index] = this.createTexture());
  }

  private growKept(width: number, height: number): void {
    const larger = this.createTexture(
      Math.max(this.kept.width, width),
      Math.max(this.kept.height, height),
    );
    const container = new Container();
    container.addChild(new Sprite(this.kept));
    this.application.renderer.render({
      container,
      target: larger,
      clear: false,
    });
    container.destroy({ children: true });
    this.replaceKept(larger);
  }

  private replaceKept(texture: RenderTexture): void {
    this.kept.destroy(true);
    this.kept = texture;
    this.keptSprite.texture = texture;
  }

  /** What the graphics card can't hold, the canvas couldn't show either. */
  private sceneSize(): { width: number; height: number } {
    const { renderer } = this.application;
    const { gl } = renderer as { gl?: WebGL2RenderingContext };
    const most = gl?.getParameter(gl.MAX_TEXTURE_SIZE) || 8192;
    const fit = (size: number) => Math.max(1, Math.min(size, most));
    return { width: fit(renderer.width), height: fit(renderer.height) };
  }

  private createTexture(
    width = this.sceneSize().width,
    height = this.sceneSize().height,
  ): RenderTexture {
    // Each pixel is copied to exactly one, so nothing is smoothed.
    const texture = RenderTexture.create({
      width,
      height,
      scaleMode: "nearest",
    });
    this.empty(texture);
    return texture;
  }

  /** Not with the renderer's `clear`: that one clears whatever was drawn on last. */
  private empty(texture: RenderTexture): void {
    this.application.renderer.render({
      container: this.nothing,
      target: texture,
      clear: true,
      clearColor: TRANSPARENT,
    });
  }
}

/** The graphics card has colours multiplied by alpha (ADR 0005), a picture file has them as they are. */
const divideByAlpha = (pixels: Uint8ClampedArray): void => {
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3];
    if (alpha === 0 || alpha === 255) continue;
    for (let channel = i; channel < i + 3; channel++) {
      pixels[channel] = (pixels[channel] * 255) / alpha;
    }
  }
};

/** Around layers with `boundingBox`. The library puts them on the stage, but they aren't part of the picture. */
const selectionFrames = (): Graphics[] =>
  (
    DataStore.getInstance().getStore("instances.editorScene.layers") ?? []
  ).flatMap(
    (layer: { boundingBoxGraphics?: Graphics }) =>
      layer.boundingBoxGraphics ?? [],
  );

const elapsedTime = (): number =>
  DataStore.getInstance().getStore("instances.editorScene.elapsedTime") ?? 0;

const isPlaying = (): boolean =>
  !!DataStore.getInstance().getStore("instances.editorScene.playing");

/** What the canvas of the editor shows, in place of what PixiJS would draw on it. */
class Preview {
  private readonly trails: Trails;
  /** How long this step has lasted. */
  private sinceStep = 0;
  /** While it is there, the canvas shows it, and the trails of the preview wait. */
  private recording: Recording | null = null;
  private readonly screen = new Container();
  private readonly frames = new Container();
  private waiting: (() => void)[] = [];

  constructor(private readonly application: Application) {
    this.trails = new Trails(application);
    const { ticker, renderer, stage } = application;
    ticker.remove(application.render, application);
    // After everything that changes the scene, as it was with PixiJS.
    ticker.add(this.tick, this, UPDATE_PRIORITY.LOW);
    // PixiJS looks for what is under the mouse in what it last drew on the canvas.
    Object.defineProperty(renderer, "lastObjectRendered", {
      get: () => stage,
    });
  }

  /** Resolves when the scene is up to date with everything that was set before, and before the screen shows it. */
  nextTick(): Promise<void> {
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  clear(): void {
    this.trails.clear();
  }

  toCanvas(): HTMLCanvasElement {
    return this.trails.toCanvas();
  }

  startRecording(): Recording {
    const trails = new Trails(this.application);
    const recording = new Recording(
      trails,
      () => this.show(trails),
      () => {
        if (this.recording === recording) this.recording = null;
        trails.destroy();
      },
    );
    this.recording = recording;
    return recording;
  }

  private tick(ticker: Ticker): void {
    if (this.recording) this.recording.tick();
    else this.step(ticker.elapsedMS);
    for (const resolve of this.waiting.splice(0)) resolve();
  }

  private step(elapsedMS: number): void {
    if (this.trails.isEmpty) {
      this.sinceStep = 0;
    } else {
      this.sinceStep += elapsedMS;
      const steps = Math.floor((this.sinceStep + ROUNDING_MS) / STEP_MS);
      this.sinceStep -= steps * STEP_MS;
      this.trails.endSteps(Math.min(steps, MOST_STEPS));
    }
    // The steps begin at the times that the frames of an export have, so that trails have the same places.
    // Not in the first one: a scene can be shorter than that.
    if (isPlaying() && elapsedTime() >= STEP_MS) {
      const step = Math.floor((elapsedTime() + ROUNDING_MS) / STEP_MS);
      this.sinceStep = elapsedTime() - step * STEP_MS;
    }
    this.trails.draw();
    this.show(this.trails, selectionFrames());
  }

  private show(trails: Trails, selected: Graphics[] = []): void {
    if (trails.picture.parent !== this.screen) {
      this.screen.removeChildren();
      this.screen.addChild(trails.picture, this.frames);
    }
    for (const frame of this.frames.removeChildren()) frame.destroy();
    for (const { context, visible } of selected) {
      if (visible) this.frames.addChild(new Graphics(context));
    }
    this.application.renderer.render({ container: this.screen, clear: true });
  }
}

/** For one export: starts empty, and is on the canvas until `end`. */
class Recording {
  private isFollowing = false;
  private steps = 0;
  private lastTime = 0;
  private onLoop: () => void = () => {};

  constructor(
    private readonly trails: Trails,
    private readonly show: () => void,
    readonly end: () => void,
  ) {}

  /** The next frame: draws the scene as it stands over the frames before. */
  addFrame(): void {
    this.trails.endSteps(1);
    this.trails.draw();
    this.show();
  }

  toCanvas(): HTMLCanvasElement {
    return this.trails.toCanvas();
  }

  /**
   * For what records the canvas while the scene plays from its start: each moment has as many drawings as that
   * frame has with `addFrame`, however fast the computer is. Resolves at the end of the scene.
   */
  followScene(): Promise<void> {
    this.isFollowing = true;
    return new Promise((resolve) => (this.onLoop = resolve));
  }

  tick(): void {
    if (!this.isFollowing) {
      // What records the canvas may only get to work once it is drawn on.
      this.show();
      return;
    }
    const time = elapsedTime();
    if (time < this.lastTime) {
      this.isFollowing = false;
      this.onLoop();
      return;
    }
    this.lastTime = time;
    const steps = Math.floor((time + ROUNDING_MS) / STEP_MS);
    this.trails.endSteps(steps - this.steps);
    this.steps = steps;
    this.trails.draw();
    this.show();
  }
}

export type { Recording };

let preview: Preview | null = null;

/** Before the viewer is there, so that it takes over from the first frame. */
export const startPreview = (): void => {
  EventDispatcher.getInstance().addEventListener(
    "application",
    "update",
    (application: Application) => {
      preview ??= new Preview(application);
    },
  );
};

export const getPreview = (): Preview => {
  if (!preview) throw new Error("The preview isn't there yet.");
  return preview;
};

/** When a scene takes the place of another, and by hand. Not an edit: it can't be undone and isn't in the file. */
export const clearTrails = (): void => preview?.clear();
