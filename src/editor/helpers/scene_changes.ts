import {
  type Application,
  type Container,
  type Graphics,
  Matrix,
  Point,
  type Sprite,
  type TextureSource,
  VideoSource,
} from "pixi.js";
import { DataStore, type LayerState } from "fra.ktu.red-component";

type ShaderType = LayerState["type"];

/**
 * What these draw follows from the picture that they get and from their settings alone. A shader that isn't in one of
 * these two lists counts as changing all the time (ADR 0017).
 */
const STILL_SHADERS: ReadonlySet<ShaderType> = new Set<ShaderType>([
  "pixelate",
  "adjustment",
  "blur",
  "hsb_blur",
  "hue_offset",
  "hue_posterize",
  "brightness_posterize",
  "palette_recolour",
  "bnw",
  "montecarlo",
  "anaglyph",
  "vlines",
  "hlines",
  "chroma",
  "scramble",
  "negative",
  "crosses",
  "recolour",
  "hnoise",
  "light_split",
  "posterize",
  "luma_key",
  "mask_to",
  "mask_from",
  "bayer_dithering",
  "primary_dithering",
  "outer_stroke",
  "bichromatic_split",
  "halftone",
  "rainbow_halo",
  "moire",
  "drop_shadow",
  "antialias",
  "rgblend",
  "dual_recolour",
  "kaleidoscope",
  "outer_glow",
  "drip",
  "edges",
  "engraving",
]);

/** The same, but the scene's time counts too, or what they remember of earlier times. While it stands still, so do they. */
const TIMED_SHADERS: ReadonlySet<ShaderType> = new Set<ShaderType>([
  "strobe",
  "vhs",
  "xerox",
  "onion_skin",
  "movement_extraction",
  "datamosh",
  "feedback",
  "time_slice",
]);

/** What the library makes of a layer or shader. */
type Instance = {
  _state: LayerState;
  getFieldValue(field: string): unknown;
};
type ShaderInstance = Instance & {
  uniforms?: { uniforms: Record<string, unknown> };
};
type LayerInstance = Instance & {
  mainSprite?: Sprite;
  shaders: ShaderInstance[];
  boundingBoxGraphics?: Graphics;
};

const read = (key: string) => DataStore.getInstance().getStore(key);

/**
 * Tells whether the scene could look different from the last time that it was asked. It doesn't wait to be told: it looks at
 * everything that the picture follows from, and what it doesn't know counts as a change (ADR 0017).
 */
export class SceneChanges {
  /** What was found last time, in the order in which it is looked at. */
  private readonly found: unknown[] = [];
  private index = 0;
  private isDifferent = false;
  private readonly watched = new WeakSet<TextureSource>();

  constructor(private readonly application: Application) {}

  check(): boolean {
    this.index = 0;
    this.lookAtScene();
    if (this.found.length !== this.index) {
      this.found.length = this.index;
      this.isDifferent = true;
    }
    const { isDifferent } = this;
    this.isDifferent = false;
    return isDifferent;
  }

  private note(value: unknown): void {
    if (
      this.index >= this.found.length ||
      !Object.is(this.found[this.index], value)
    ) {
      this.found[this.index] = value;
      this.isDifferent = true;
    }
    this.index++;
  }

  private lookAtScene(): void {
    const { renderer, stage, canvas } = this.application;
    this.note(canvas.width);
    this.note(canvas.height);
    this.note(renderer.resolution);
    this.note(renderer.background.color.toNumber());
    const { gl } = renderer as { gl?: WebGL2RenderingContext };
    if (!gl || gl.isContextLost()) this.isDifferent = true;

    // Every edit, undo and redo, and another file.
    this.lookAt(read("editorScene"));
    this.note(!!read("instances.editorScene.playing"));

    const layers: LayerInstance[] = read("instances.editorScene.layers") ?? [];
    const sprites = new Map<Container, LayerInstance>();
    const frames = new Set<Container>();
    for (const layer of layers) {
      this.lookAtFields(layer);
      if (layer.mainSprite) sprites.set(layer.mainSprite, layer);
      if (layer.boundingBoxGraphics) frames.add(layer.boundingBoxGraphics);
      for (const shader of layer.shaders) this.lookAtShader(shader);
    }
    const shaders: ShaderInstance[] =
      read("instances.editorScene.shaders") ?? [];
    for (const shader of shaders) this.lookAtShader(shader);

    for (const child of stage.children) {
      this.note(child.uid);
      const layer = sprites.get(child);
      if (layer) this.lookAtSprite(layer);
      // Around a layer, wherever that is.
      else if (frames.has(child)) this.note(child.visible);
      else this.isDifferent = true;
    }
  }

  /** What a file could hold. */
  private lookAt(value: unknown): void {
    if (typeof value !== "object" || value === null) {
      this.note(value);
      return;
    }
    const prototype = Object.getPrototypeOf(value);
    if (Array.isArray(value) || ArrayBuffer.isView(value)) {
      const list = value as ArrayLike<unknown>;
      this.note(list.length);
      for (let i = 0; i < list.length; i++) this.lookAt(list[i]);
    } else if (prototype === Object.prototype || prototype === null) {
      for (const key in value) {
        this.note(key);
        this.lookAt((value as Record<string, unknown>)[key]);
      }
      // So that what is in this one isn't taken for what comes after it.
      this.note(undefined);
    } else if (value instanceof Point) {
      this.note(value.x);
      this.note(value.y);
    } else if (value instanceof Matrix) {
      for (const key of ["a", "b", "c", "d", "tx", "ty"] as const) {
        this.note(value[key]);
      }
    } else {
      this.isDifferent = true;
    }
  }

  /** What signals, modulators, the time and the mouse make of the fields that follow them. */
  private lookAtFields(instance: Instance): void {
    const { signaledFields } = instance._state;
    for (const field in signaledFields) {
      if (signaledFields[field]) this.lookAt(instance.getFieldValue(field));
    }
  }

  private lookAtShader(shader: ShaderInstance): void {
    const type = shader._state.type as ShaderType;
    if (TIMED_SHADERS.has(type)) {
      this.note(read("instances.editorScene.elapsedTime"));
    } else if (!STILL_SHADERS.has(type)) {
      this.isDifferent = true;
    }
    this.lookAtFields(shader);
    this.lookAt(shader.uniforms?.uniforms);
  }

  private lookAtSprite({ _state, mainSprite }: LayerInstance): void {
    const sprite = mainSprite!;
    const { position, scale, pivot, skew, anchor, texture } = sprite;
    for (const { x, y } of [position, scale, pivot, skew, anchor]) {
      this.note(x);
      this.note(y);
    }
    this.note(sprite.rotation);
    this.note(sprite.alpha);
    this.note(sprite.tint);
    this.note(sprite.blendMode);
    this.note(sprite.visible);
    this.note(texture.uid);
    const { source } = texture;
    this.note(source.uid);
    this.watch(source);

    if (_state.type === "background") return;
    // A camera never stands still, and nobody knows what a new type does.
    if (_state.type !== "video") this.isDifferent = true;
    else if (source instanceof VideoSource) this.lookAtVideo(source.resource);
  }

  private lookAtVideo(video: HTMLVideoElement): void {
    const isStill =
      !read("instances.editorScene.playing") &&
      video.paused &&
      !video.seeking &&
      video.readyState >= video.HAVE_CURRENT_DATA;
    if (!isStill) this.isDifferent = true;
    this.note(video.currentTime);
  }

  /** PixiJS gives a new picture to the graphics card only when its source says that there is one. */
  private watch(source: TextureSource): void {
    if (this.watched.has(source)) return;
    this.watched.add(source);
    source.on("update", this.onUpdate);
    source.on("resize", this.onUpdate);
    this.isDifferent = true;
  }

  private readonly onUpdate = (): void => {
    this.isDifferent = true;
  };
}
