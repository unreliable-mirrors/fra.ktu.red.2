import {
  type Application,
  Container,
  Graphics,
  Mesh,
  PlaneGeometry,
  RenderTexture,
  Shader,
  Sprite,
  type TEXTURE_FORMATS,
  Texture,
  TexturePool,
  type Ticker,
  UniformGroup,
  UPDATE_PRIORITY,
} from "pixi.js";
import {
  DataStore,
  EventDispatcher,
  keepPicturesApart,
} from "fra.ktu.red-component";
import { SceneChanges } from "./scene_changes";
import { getTrailFade } from "./trail_fade";

/** So often a drawing stays, in the preview and in exports, whatever the screen does. */
export const FRAME_RATE = 30;
const STEP_MS = 1000 / FRAME_RATE;
/** Times are sums of fractions, and one that is a hair too small must not miss its step. */
const ROUNDING_MS = 0.01;
/** After a pause, such as in a tab that wasn't shown, no more than this is caught up with. */
const MOST_STEPS = FRAME_RATE;

/** So long after the last change the scene is still drawn at every tick, and at least so often. */
const AWAKE_MS = 500;
const AWAKE_DRAWINGS = 5;
/** And from then on once in so long, in case that something changed which `SceneChanges` doesn't know of (ADR 0017). */
const LOOK_AGAIN_MS = 1000;
/** So many steps of the trails are looked ahead, more than there are until then. */
const STEPS_AHEAD = 2 * FRAME_RATE;

const TRANSPARENT = [0, 0, 0, 0] as [number, number, number, number];

/** Of each pixel on the graphics card. */
type Formats = { kept: TEXTURE_FORMATS; drawing: TEXTURE_FORMATS };
/** With these a faint background fades a trail out until nothing of it is left (ADR 0008). */
const PRECISE: Formats = { kept: "rgba32float", drawing: "rgba16float" };
/** Every graphics card has this. A faint background stops fading early in it, and leaves a ghost. */
const COARSE: Formats = { kept: "rgba8unorm", drawing: "rgba8unorm" };

/**
 * Both shaders take each pixel from the same place, and once. Sprites would do, but each costs as much time as a
 * whole scene where there is no graphics card.
 */
const VERTEX = `#version 300 es
in vec2 aPosition;
out vec2 vPosition;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;

void main() {
  mat3 matrix = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((matrix * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vPosition = aPosition;
}`;

/**
 * A drawing as 8 bits would have it, but for the rounding. A float can also be below 0, above 1 or no number at all,
 * and what is kept would never get rid of that.
 */
const DRAWING_FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vPosition;
out vec4 finalColor;
uniform sampler2D uDrawing;

vec4 drawingAt(ivec2 place) {
  vec4 drawing = texelFetch(uDrawing, place, 0);
  drawing = mix(drawing, vec4(0.0), isnan(drawing));
  float alpha = clamp(drawing.a, 0.0, 1.0);
  return vec4(clamp(drawing.rgb, 0.0, alpha), alpha);
}
`;

/** The newest drawing over what is kept, as that will be at the end of this step: with a fade of 1 nothing is left. */
const PICTURE_FRAGMENT = `${DRAWING_FRAGMENT}
uniform sampler2D uKept;
uniform float uFade;

void main() {
  ivec2 place = ivec2(vPosition);
  vec4 drawing = drawingAt(place);
  finalColor = drawing + texelFetch(uKept, place, 0) * (1.0 - drawing.a) * (1.0 - uFade);
}`;

const STEPS = `${DRAWING_FRAGMENT}
uniform float uCount;
uniform float uFade;

/** The share of what is kept that a step takes away. */
float lossOf(vec4 drawing) {
  return drawing.a + uFade * (1.0 - drawing.a);
}
`;

/** A drawing over itself, uCount times, fading in between. */
const STEPS_FRAGMENT = `${STEPS}
void main() {
  vec4 drawing = drawingAt(ivec2(vPosition));
  float loss = lossOf(drawing);
  float times = loss > 0.0 ? (1.0 - pow(1.0 - loss, uCount)) / loss : uCount;
  finalColor = uCount == 1.0 ? drawing : drawing * times;
}`;

/** What uCount steps take away of what was kept before them. Only for a fade: without one, blending does it. */
const LOSS_FRAGMENT = `${STEPS}
void main() {
  float loss = lossOf(drawingAt(ivec2(vPosition)));
  finalColor = vec4(0.0, 0.0, 0.0, uCount == 1.0 ? loss : 1.0 - pow(1.0 - loss, uCount));
}`;

/**
 * The same as both, for what is kept in 8 bits. There a small loss would be rounded to none, so what is left is
 * rounded down: a fade ends, though sooner than it should.
 */
const COARSE_FADE_FRAGMENT = `${STEPS}
uniform sampler2D uKept;

void main() {
  ivec2 place = ivec2(vPosition);
  finalColor = texelFetch(uKept, place, 0);
  // What a smaller size of the scene hides.
  if (any(greaterThanEqual(place, textureSize(uDrawing, 0)))) return;
  vec4 drawing = drawingAt(place);
  float rest = 1.0 - lossOf(drawing);
  for (int i = 0; i < int(uCount); i++) {
    finalColor = drawing + floor(finalColor * 255.0 * rest) / 255.0;
  }
}`;

/**
 * Draws nothing, but the graphics card tells whether it got to a pixel: that is one which the next steps with the same
 * drawing would change, in the 8 bits that the canvas and a picture file have. What is kept only ever moves in one
 * direction then, so it is enough to compare with the last of them.
 */
const UNSETTLED_FRAGMENT = `${DRAWING_FRAGMENT}
const float STEPS_AHEAD = ${STEPS_AHEAD}.0;
uniform sampler2D uKept;
uniform float uFade;

void main() {
  ivec2 place = ivec2(vPosition);
  vec4 drawing = drawingAt(place);
  vec4 kept = texelFetch(uKept, place, 0);
  float shown = (1.0 - drawing.a) * (1.0 - uFade);
  float loss = drawing.a + uFade * (1.0 - drawing.a);
  float rest = pow(1.0 - loss, STEPS_AHEAD);
  vec4 later = kept * rest + (loss > 0.0 ? drawing * (1.0 - rest) / loss : vec4(0.0));
  vec4 now = floor((drawing + kept * shown) * 255.0 + 0.5);
  if (now == floor((drawing + later * shown) * 255.0 + 0.5)) discard;
  finalColor = vec4(0.0);
}`;

/** The same for what is kept in 8 bits, where rounding decides what a step does: only where nothing builds up or fades. */
const COARSE_UNSETTLED_FRAGMENT = `${DRAWING_FRAGMENT}
uniform sampler2D uKept;
uniform float uFade;

void main() {
  ivec2 place = ivec2(vPosition);
  vec4 drawing = drawingAt(place);
  bool isEmpty = drawing == vec4(0.0) && (uFade == 0.0 || texelFetch(uKept, place, 0) == vec4(0.0));
  if (drawing.a == 1.0 || uFade == 1.0 || isEmpty) discard;
  finalColor = vec4(0.0);
}`;

const createLayer = (
  fragment: string,
  resources: Record<string, unknown>,
): Mesh<PlaneGeometry, Shader> =>
  new Mesh({
    geometry: new PlaneGeometry({ verticesX: 2, verticesY: 2 }),
    shader: Shader.from({ gl: { vertex: VERTEX, fragment }, resources }),
  });

const fitLayer = (
  { geometry }: Mesh<PlaneGeometry, Shader>,
  { width, height }: Texture,
): void => {
  if (geometry.width === width && geometry.height === height) return;
  // `build` keeps the size that it has, whatever it is told.
  geometry.width = width;
  geometry.height = height;
  geometry.build({});
};

/**
 * PixiJS keeps what a shader gives to the next one in textures of this pool, and doesn't say in which format. In 8 bits a
 * faint background would get a tint there (ADR 0011). Only while a scene is drawn, as others use the pool too.
 */
const withPoolOf = (format: TEXTURE_FORMATS, draw: () => void): void => {
  const { textureOptions } = TexturePool;
  const { format: before } = textureOptions;
  textureOptions.format = format;
  try {
    draw();
  } finally {
    textureOptions.format = before;
  }
};

let canBePrecise: boolean | undefined;

/** What a graphics card says that it can isn't enough: a mistake would leave the preview black. */
const formatsOf = ({ gl }: { gl?: WebGL2RenderingContext }): Formats => {
  // Asked for in the context that draws too, as it is only allowed there from then on.
  const isAllowed =
    !!gl?.getExtension("EXT_color_buffer_float") &&
    !!gl.getExtension("EXT_float_blend");
  if (!isAllowed) return COARSE;
  canBePrecise ??= tryToBlend();
  return canBePrecise ? PRECISE : COARSE;
};

/** Draws a half transparent white into floats twice, and looks whether three quarters are there. */
const tryToBlend = (): boolean => {
  const gl = document.createElement("canvas").getContext("webgl2");
  if (!gl) return false;
  gl.getExtension("EXT_color_buffer_float");
  gl.getExtension("EXT_float_blend");
  const program = gl.createProgram()!;
  for (const [type, source] of [
    [
      gl.VERTEX_SHADER,
      "void main() { gl_Position = vec4(0, 0, 0, 1); gl_PointSize = 1.0; }",
    ],
    [
      gl.FRAGMENT_SHADER,
      "precision highp float; void main() { gl_FragColor = vec4(0.5); }",
    ],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.viewport(0, 0, 1, 1);
  const works = [gl.RGBA16F, gl.RGBA32F].every((format) => {
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, 1, 1);
    gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      gl.getParameter(gl.TEXTURE_BINDING_2D),
      0,
    );
    gl.drawArrays(gl.POINTS, 0, 1);
    gl.drawArrays(gl.POINTS, 0, 1);
    const pixel = new Float32Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, pixel);
    return pixel.every((value) => Math.abs(value - 0.75) < 0.01);
  });
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return works;
};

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
  /** Only for a fade in 8 bits, which reads what is kept and can't write to it at the same time. */
  private spare: RenderTexture | null = null;
  /** What is drawn into in turn. The second is only made for a screen that is faster than the steps. */
  private readonly drawings: RenderTexture[] = [];
  /** One of these. It lies over what is kept. */
  private newest: RenderTexture | null = null;
  /** One of these too: the first of this step, often the newest as well. */
  private staying: RenderTexture | null = null;
  private readonly steps = new UniformGroup({
    uCount: { value: 1, type: "f32" },
    uFade: { value: 0, type: "f32" },
  });
  private readonly pictureLayer = createLayer(PICTURE_FRAGMENT, {
    uKept: Texture.EMPTY.source,
    uDrawing: Texture.EMPTY.source,
    steps: this.steps,
  });
  /** What `endSteps` draws: the first only for a fade. */
  private readonly lossLayer = createLayer(LOSS_FRAGMENT, {
    uDrawing: Texture.EMPTY.source,
    steps: this.steps,
  });
  private readonly stepsLayer = createLayer(STEPS_FRAGMENT, {
    uDrawing: Texture.EMPTY.source,
    steps: this.steps,
  });
  private readonly stepsLayers = new Container();
  /** In place of both, for a fade in 8 bits. In a container, as PixiJS ignores the blend mode of what it is told to draw. */
  private readonly coarseFade = new Container();
  private readonly coarseFadeLayer = createLayer(COARSE_FADE_FRAGMENT, {
    uKept: Texture.EMPTY.source,
    uDrawing: Texture.EMPTY.source,
    steps: this.steps,
  });
  private readonly nothing = new Container();
  private readonly formats: Formats;
  private readonly unsettledLayer: Mesh<PlaneGeometry, Shader>;
  /** Asks the graphics card whether the next steps would change the picture. The answer takes a moment. */
  private question: WebGLQuery | null = null;

  constructor(private readonly application: Application) {
    this.formats = formatsOf(application.renderer as object);
    this.kept = this.createTexture(this.formats.kept);
    // It has what is kept in it, and takes the place of what was there.
    this.pictureLayer.blendMode = "none";
    this.pictureLayer.visible = false;
    this.picture.addChild(this.pictureLayer);
    this.lossLayer.blendMode = "erase";
    this.stepsLayers.addChild(this.lossLayer, this.stepsLayer);
    this.coarseFadeLayer.blendMode = "none";
    this.coarseFade.addChild(this.coarseFadeLayer);
    this.unsettledLayer = createLayer(
      this.formats === COARSE ? COARSE_UNSETTLED_FRAGMENT : UNSETTLED_FRAGMENT,
      {
        uKept: Texture.EMPTY.source,
        uDrawing: Texture.EMPTY.source,
        steps: this.steps,
      },
    );
  }

  get isEmpty(): boolean {
    return !this.newest;
  }

  /** Draws the scene as it stands, in place of the newest drawing. */
  draw(): void {
    this.newest = this.getDrawing();
    this.staying ??= this.newest;
    for (const frame of selectionFrames()) frame.renderable = false;
    withPoolOf(this.formats.drawing, () =>
      this.application.renderer.render({
        container: this.application.stage,
        target: this.newest!,
        clear: true,
        clearColor: TRANSPARENT,
      }),
    );
    this.paint();
  }

  /** The same as `draw` for a scene that looks as it did, without drawing it. */
  drawSame(): void {
    if (!this.newest) return;
    this.staying ??= this.newest;
    this.paint();
  }

  /** The newest drawing over what is kept. */
  private paint(): void {
    this.steps.uniforms.uFade = getTrailFade();
    this.connect(this.pictureLayer, this.newest!);
    this.pictureLayer.visible = true;
  }

  private connect(layer: Mesh<PlaneGeometry, Shader>, drawing: Texture): void {
    fitLayer(layer, drawing);
    layer.shader!.resources.uKept = this.kept.source;
    layer.shader!.resources.uDrawing = drawing.source;
  }

  /**
   * To be called once the picture is on the canvas. Whether it stays as it is for the next `STEPS_AHEAD` steps, if the
   * drawing stays the same, is known a few ticks later.
   */
  askIfSettled(): void {
    const { renderer } = this.application;
    const { gl } = renderer as { gl?: WebGL2RenderingContext };
    if (!gl || !this.newest) return;
    this.forgetQuestion();
    this.question = gl.createQuery();
    if (!this.question) return;
    this.connect(this.unsettledLayer, this.newest);
    gl.beginQuery(gl.ANY_SAMPLES_PASSED, this.question);
    renderer.render({ container: this.unsettledLayer, clear: false });
    gl.endQuery(gl.ANY_SAMPLES_PASSED);
  }

  get isAsking(): boolean {
    return !!this.question;
  }

  /** The answer, once: undefined as long as there is none. */
  readAnswer(): boolean | undefined {
    const { gl } = this.application.renderer as { gl?: WebGL2RenderingContext };
    if (!gl || !this.question) return undefined;
    if (!gl.getQueryParameter(this.question, gl.QUERY_RESULT_AVAILABLE)) {
      return undefined;
    }
    const isSettled =
      !gl.isContextLost() &&
      !gl.getQueryParameter(this.question, gl.QUERY_RESULT);
    this.forgetQuestion();
    return isSettled;
  }

  /** The scene changed meanwhile. */
  forgetQuestion(): void {
    const { gl } = this.application.renderer as { gl?: WebGL2RenderingContext };
    if (this.question) gl?.deleteQuery(this.question);
    this.question = null;
  }

  /** So many steps are over: their drawing stays, once for each, and what was kept before fades as often. */
  endSteps(count: number): void {
    if (!this.staying || count < 1) return;
    const fade = getTrailFade();
    this.steps.uniforms.uCount = count;
    this.steps.uniforms.uFade = fade;
    if (fade > 0 && this.formats === COARSE) {
      this.fadeCoarsely(this.staying);
    } else {
      this.lossLayer.visible = fade > 0;
      // With a fade, the alpha of the drawing isn't all that is taken away.
      this.stepsLayer.blendMode = fade > 0 ? "add" : "normal";
      for (const layer of [this.lossLayer, this.stepsLayer]) {
        fitLayer(layer, this.staying);
        layer.shader!.resources.uDrawing = this.staying.source;
      }
      this.application.renderer.render({
        container: this.stepsLayers,
        target: this.kept,
        clear: false,
      });
    }
    this.staying = null;
  }

  private fadeCoarsely(drawing: RenderTexture): void {
    const { kept } = this;
    const { width, height } = kept;
    if (this.spare?.width !== width || this.spare.height !== height) {
      this.letGo();
      this.spare?.destroy(true);
      this.spare = this.createTexture(this.formats.kept, width, height);
    }
    fitLayer(this.coarseFadeLayer, kept);
    this.coarseFadeLayer.shader!.resources.uKept = kept.source;
    this.coarseFadeLayer.shader!.resources.uDrawing = drawing.source;
    this.application.renderer.render({
      container: this.coarseFade,
      target: this.spare,
      clear: false,
    });
    this.kept = this.spare;
    this.spare = kept;
  }

  clear(): void {
    this.newest = this.staying = null;
    this.pictureLayer.visible = false;
    const { width, height } = this.sceneSize();
    if (this.kept.width === width && this.kept.height === height) {
      this.empty(this.kept);
    } else {
      this.replaceKept(this.createTexture(this.formats.kept));
    }
  }

  /** As a picture file has it: transparent where nothing was drawn. */
  toCanvas(): HTMLCanvasElement {
    const { renderer } = this.application;
    const texture = this.createTexture("rgba8unorm");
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
    this.forgetQuestion();
    this.letGo();
    for (const layer of this.layers) {
      layer.geometry.destroy();
      layer.destroy();
    }
    this.picture.destroy();
    this.stepsLayers.destroy();
    this.coarseFade.destroy();
    this.nothing.destroy();
    this.kept.destroy(true);
    this.spare?.destroy(true);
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
    this.letGo();
    drawing?.destroy(true);
    return (this.drawings[index] = this.createTexture(this.formats.drawing));
  }

  /** A shader mustn't have a texture that is destroyed. `draw` and `endSteps` give them theirs again. */
  private letGo(): void {
    const nothing = Texture.EMPTY.source;
    for (const layer of this.layers) {
      layer.shader!.resources.uDrawing = nothing;
    }
    for (const layer of [
      this.pictureLayer,
      this.coarseFadeLayer,
      this.unsettledLayer,
    ]) {
      layer.shader!.resources.uKept = nothing;
    }
  }

  private get layers(): Mesh<PlaneGeometry, Shader>[] {
    return [
      this.pictureLayer,
      this.lossLayer,
      this.stepsLayer,
      this.coarseFadeLayer,
      this.unsettledLayer,
    ];
  }

  private growKept(width: number, height: number): void {
    const larger = this.createTexture(
      this.formats.kept,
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
    this.letGo();
    this.kept.destroy(true);
    this.kept = texture;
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
    format: TEXTURE_FORMATS,
    width = this.sceneSize().width,
    height = this.sceneSize().height,
  ): RenderTexture {
    // Each pixel is copied to exactly one, so nothing is smoothed.
    const texture = RenderTexture.create({
      width,
      height,
      format,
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
  private readonly changes: SceneChanges;
  /** How long this step has lasted. */
  private sinceStep = 0;
  /** Steps that are over, but that the trails weren't told of, as they would change nothing that can be seen. */
  private owedSteps = 0;
  /** How long the scene has looked the same, and how often it was drawn meanwhile. */
  private sinceChange = 0;
  private drawings = 0;
  private sinceDrawing = 0;
  /** Whether the trails too stay as they are for now, so that the canvas can stay as it is. */
  private isSettled = false;
  /** While it is there, the canvas shows it, and the trails of the preview wait. */
  private recording: Recording | null = null;
  private readonly screen = new Container();
  private readonly frames = new Container();
  private waiting: (() => void)[] = [];

  constructor(private readonly application: Application) {
    this.trails = new Trails(application);
    this.changes = new SceneChanges(application);
    const { ticker, renderer, stage, canvas } = application;
    ticker.remove(application.render, application);
    // After everything that changes the scene, as it was with PixiJS.
    ticker.add(this.tick, this, UPDATE_PRIORITY.LOW);
    // PixiJS looks for what is under the mouse in what it last drew on the canvas.
    Object.defineProperty(renderer, "lastObjectRendered", {
      get: () => stage,
    });
    // What the browser may have done to the canvas meanwhile can't be seen in the scene.
    const wake = () => this.wake();
    canvas.addEventListener("webglcontextrestored", wake);
    document.addEventListener("visibilitychange", wake);
    for (const event of ["pageshow", "focus", "resize"]) {
      window.addEventListener(event, wake);
    }
  }

  /** Draws the scene at every tick again, until it has looked the same for a while. */
  private wake(): void {
    this.sinceChange = this.drawings = 0;
    this.isSettled = false;
    this.trails.forgetQuestion();
  }

  /** Resolves when the scene is up to date with everything that was set before, and before the screen shows it. */
  nextTick(): Promise<void> {
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  clear(): void {
    this.trails.clear();
    this.wake();
  }

  toCanvas(): HTMLCanvasElement {
    return this.trails.toCanvas();
  }

  startRecording(): Recording {
    const trails = new Trails(this.application);
    // Shaders such as Onion Skin have pictures of earlier frames too.
    const endPictures = keepPicturesApart("editorScene");
    const recording = new Recording(
      trails,
      () => this.show(trails),
      () => {
        if (this.recording === recording) this.recording = null;
        endPictures();
        trails.destroy();
        // The canvas still shows the recording.
        this.wake();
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
      this.sinceStep = this.owedSteps = 0;
    } else {
      this.sinceStep += elapsedMS;
      const steps = Math.floor((this.sinceStep + ROUNDING_MS) / STEP_MS);
      this.sinceStep -= steps * STEP_MS;
      this.owedSteps += Math.min(steps, MOST_STEPS);
    }
    // The steps begin at the times that the frames of an export have, so that trails have the same places.
    // Not in the first one: a scene can be shorter than that.
    if (isPlaying() && elapsedTime() >= STEP_MS) {
      const step = Math.floor((elapsedTime() + ROUNDING_MS) / STEP_MS);
      this.sinceStep = elapsedTime() - step * STEP_MS;
    }
    const drawsScene = this.needsScene(elapsedMS);
    if (!drawsScene) {
      this.isSettled = this.trails.readAnswer() ?? this.isSettled;
      if (this.isSettled && this.owedSteps < STEPS_AHEAD) return;
      // Between two steps it is the same picture.
      if (this.owedSteps === 0) return;
    }
    this.trails.endSteps(this.owedSteps);
    this.owedSteps = 0;
    if (drawsScene) this.trails.draw();
    else this.trails.drawSame();
    this.show(this.trails, selectionFrames());
    if (!this.isAwake && !this.trails.isAsking) this.trails.askIfSettled();
  }

  private get isAwake(): boolean {
    return this.sinceChange < AWAKE_MS || this.drawings < AWAKE_DRAWINGS;
  }

  /** If in doubt it does: a preview that stands still when it shouldn't is worse than one that draws too often. */
  private needsScene(elapsedMS: number): boolean {
    this.sinceChange += elapsedMS;
    this.sinceDrawing += elapsedMS;
    if (this.changes.check() || this.trails.isEmpty) this.wake();
    if (!this.isAwake && this.sinceDrawing < LOOK_AGAIN_MS) return false;
    this.drawings++;
    this.sinceDrawing = 0;
    return true;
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
      if (!this.trails.isEmpty) this.show();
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
