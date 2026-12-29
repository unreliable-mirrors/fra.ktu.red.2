import {
  AdjustmentShader,
  AnaglyphShader,
  AntialiasShader,
  BichromaticSplitShader,
  BayerDitheringShader,
  BrightnessPosterizeShader,
  BlurShader,
  BnwShader,
  ChromaShader,
  CrossesShader,
  DatamoshShader,
  DripShader,
  DropShadowShader,
  EdgesShader,
  EngravingShader,
  FeedbackShader,
  DataStore,
  DisplayLayerState,
  HalftoneShader,
  HLinesShader,
  HNoiseShader,
  HSBBlurShader,
  HueOffsetShader,
  HuePosterizeShader,
  KaleidoscopeShader,
  LightSplitShader,
  MaskFromShader,
  LumaKeyShader,
  MaskToShader,
  MoireShader,
  MontecarloShader,
  MovementExtractionShader,
  NegativeShader,
  OnionSkinShader,
  OuterGlowShader,
  OuterStrokeShader,
  PosterizeShader,
  PixelateShader,
  PrimaryDitheringShader,
  RainbowHaloShader,
  PaletteRecolourShader,
  RecolourShader,
  DualRecolourShader,
  RGBlendShader,
  ScrambleShader,
  StrobeShader,
  ShaderLayerState,
  VhsShader,
  VLinesShader,
  TimeSliceShader,
  XeroxShader,
} from "fra.ktu.red-component";
import { ICommand } from "../icommand";
import { touchThingsById } from "../../helpers/active_helper";
import { NameNumber } from "../../helpers/name_number";

export class AddShaderCommand implements ICommand {
  historyLabel = "AddShaderCommand";
  id!: number;
  oldId!: number;
  shaderType: string;
  destinationLayerId?: number;
  createdShaderState?: ShaderLayerState;
  nameNumber = new NameNumber();
  constructor(shaderType: string, destinationLayerId?: number) {
    this.shaderType = shaderType;
    this.destinationLayerId = destinationLayerId;
  }
  execute(): void {
    let shaderState: ShaderLayerState;
    if (!this.createdShaderState) {
      this.nameNumber.taking();
      switch (this.shaderType) {
        case "bichromatic_split":
          shaderState = BichromaticSplitShader.getDefaultState("editorScene");
          break;
        case "pixelate":
          shaderState = PixelateShader.getDefaultState("editorScene");
          break;
        case "blur":
          shaderState = BlurShader.getDefaultState("editorScene");
          break;
        case "bnw":
          shaderState = BnwShader.getDefaultState("editorScene");
          break;
        case "montecarlo":
          shaderState = MontecarloShader.getDefaultState("editorScene");
          break;
        case "anaglyph":
          shaderState = AnaglyphShader.getDefaultState("editorScene");
          break;
        case "bayer_dithering":
          shaderState = BayerDitheringShader.getDefaultState("editorScene");
          break;
        case "vlines":
          shaderState = VLinesShader.getDefaultState("editorScene");
          break;
        case "hlines":
          shaderState = HLinesShader.getDefaultState("editorScene");
          break;
        case "halftone":
          shaderState = HalftoneShader.getDefaultState("editorScene");
          break;
        case "hsb_blur":
          shaderState = HSBBlurShader.getDefaultState("editorScene");
          break;
        case "hue_offset":
          shaderState = HueOffsetShader.getDefaultState("editorScene");
          break;
        case "hue_posterize":
          shaderState = HuePosterizeShader.getDefaultState("editorScene");
          break;
        case "brightness_posterize":
          shaderState =
            BrightnessPosterizeShader.getDefaultState("editorScene");
          break;
        case "palette_recolour":
          shaderState = PaletteRecolourShader.getDefaultState("editorScene");
          break;
        case "adjustment":
          shaderState = AdjustmentShader.getDefaultState("editorScene");
          break;
        case "chroma":
          shaderState = ChromaShader.getDefaultState("editorScene");
          break;
        case "luma_key":
          shaderState = LumaKeyShader.getDefaultState("editorScene");
          break;
        case "mask_to":
          shaderState = MaskToShader.getDefaultState("editorScene");
          break;
        case "mask_from":
          shaderState = MaskFromShader.getDefaultState("editorScene");
          break;
        case "scramble":
          shaderState = ScrambleShader.getDefaultState("editorScene");
          break;
        case "negative":
          shaderState = NegativeShader.getDefaultState("editorScene");
          break;
        case "outer_stroke":
          shaderState = OuterStrokeShader.getDefaultState("editorScene");
          break;
        case "crosses":
          shaderState = CrossesShader.getDefaultState("editorScene");
          break;
        case "rainbow_halo":
          shaderState = RainbowHaloShader.getDefaultState("editorScene");
          break;
        case "moire":
          shaderState = MoireShader.getDefaultState("editorScene");
          break;
        case "drop_shadow":
          shaderState = DropShadowShader.getDefaultState("editorScene");
          break;
        case "onion_skin":
          shaderState = OnionSkinShader.getDefaultState("editorScene");
          break;
        case "strobe":
          shaderState = StrobeShader.getDefaultState("editorScene");
          break;
        case "antialias":
          shaderState = AntialiasShader.getDefaultState("editorScene");
          break;
        case "movement_extraction":
          shaderState = MovementExtractionShader.getDefaultState("editorScene");
          break;
        case "rgblend":
          shaderState = RGBlendShader.getDefaultState("editorScene");
          break;
        case "kaleidoscope":
          shaderState = KaleidoscopeShader.getDefaultState("editorScene");
          break;
        case "datamosh":
          shaderState = DatamoshShader.getDefaultState("editorScene");
          break;
        case "drip":
          shaderState = DripShader.getDefaultState("editorScene");
          break;
        case "edges":
          shaderState = EdgesShader.getDefaultState("editorScene");
          break;
        case "feedback":
          shaderState = FeedbackShader.getDefaultState("editorScene");
          break;
        case "engraving":
          shaderState = EngravingShader.getDefaultState("editorScene");
          break;
        case "outer_glow":
          shaderState = OuterGlowShader.getDefaultState("editorScene");
          break;
        case "vhs":
          shaderState = VhsShader.getDefaultState("editorScene");
          break;
        case "time_slice":
          shaderState = TimeSliceShader.getDefaultState("editorScene");
          break;
        case "xerox":
          shaderState = XeroxShader.getDefaultState("editorScene");
          break;
        case "recolour":
          shaderState = RecolourShader.getDefaultState("editorScene");
          break;
        case "dual_recolour":
          shaderState = DualRecolourShader.getDefaultState("editorScene");
          break;
        case "hnoise":
          shaderState = HNoiseShader.getDefaultState("editorScene");
          break;
        case "light_split":
          shaderState = LightSplitShader.getDefaultState("editorScene");
          break;
        case "posterize":
          shaderState = PosterizeShader.getDefaultState("editorScene");
          break;
        case "primary_dithering":
          shaderState = PrimaryDitheringShader.getDefaultState("editorScene");
          break;
        default:
          shaderState = PixelateShader.getDefaultState("editorScene");
      }
      this.nameNumber.taken();
      this.createdShaderState = shaderState;
    } else {
      shaderState = this.createdShaderState;
      this.nameNumber.takeAgain();
    }

    this.id = shaderState.id;
    this.oldId = DataStore.getInstance().getStore("activeThingId");
    DataStore.getInstance().setStore("activeThingId", this.id);
    touchThingsById(this.oldId);

    if (this.destinationLayerId !== undefined) {
      const layer = (
        DataStore.getInstance().getStore(
          "editorScene.layers",
        ) as DisplayLayerState[]
      ).find((layer) => layer.id === this.destinationLayerId);
      if (layer) {
        layer.shaders.push(shaderState);
        console.log("SHADERS", layer.shaders);
        DataStore.getInstance().touch("editorScene.layers.!" + layer.id);
      }
    } else {
      const shaders: ShaderLayerState[] = DataStore.getInstance().getStore(
        "editorScene.shaders",
      );

      shaders.push(shaderState);
      DataStore.getInstance().touch("editorScene.shaders");
    }
  }
  revert(): void {
    this.nameNumber.giveBack();
    if (this.destinationLayerId !== undefined) {
      const layer = (
        DataStore.getInstance().getStore(
          "editorScene.layers",
        ) as DisplayLayerState[]
      ).find((layer) => layer.id === this.destinationLayerId);
      if (layer) {
        const index = layer.shaders.findIndex(
          (shader) => shader.id === this.id,
        );
        if (index !== -1) {
          layer.shaders.splice(index, 1);
          DataStore.getInstance().touch("editorScene.layers.!" + layer.id);
        }
      }
    } else {
      const shaders: ShaderLayerState[] = DataStore.getInstance().getStore(
        "editorScene.shaders",
      );
      const index = shaders.findIndex((shader) => shader.id === this.id);
      if (index !== -1) {
        shaders.splice(index, 1);
        DataStore.getInstance().touch("editorScene.shaders");
      }
    }
    DataStore.getInstance().setStore("activeThingId", this.oldId);
    touchThingsById(this.oldId);
  }
}
