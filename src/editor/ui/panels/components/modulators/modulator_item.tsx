import jsx from "texsaur";
import { DataStore, KTUComponent } from "fra.ktu.red-component";
import {
  IconClose,
  IconDuplicate,
  IconPause,
  IconPlay,
} from "../../../../../ktu/helpers/icons";
import { executeCommand } from "../../../../../ktu/helpers/commands_manager";
import { DuplicateModulatorCommand } from "../../../../commands/modulators/duplicate_modulator_command";
import { MODULATOR_SETTINGS } from "../../../../settings/isetting";
import { ModulatorState } from "fra.ktu.red-component";
import { LineChart } from "chartist";
import { IModulator } from "fra.ktu.red-component/dist/modulators/imodulator";
import { GenericInputComponent } from "../generic_input";
import { RemoveModulatorCommand } from "../../../../commands/modulators/remove_modulator_command";
import { keyboardShortcuts } from "../../../../../ktu/helpers/keyboard_shortcuts";
import { ActivateThingCommand } from "../../../../commands/activate_thing_command";
import { ToggleModulatorCommand } from "../../../../commands/modulators/toggle_modulator_command";

class ModulatorItem extends KTUComponent {
  valueRenderer?: Element;
  chart?: LineChart;

  constructor(props: { binding?: string }) {
    super(props);
  }

  setupHook() {
    const state: ModulatorState = this.bindingData[this.bindingKeys[0]];

    const modulator = (
      DataStore.getInstance().getStore(
        "instances.editorScene.modulators",
      ) as IModulator[]
    ).find((modulator) => modulator.id === state.id)!;

    if (modulator) {
      modulator.hook = () => {
        if (this.valueRenderer) {
          this.valueRenderer.innerHTML = modulator.value.toFixed(2);
          this.chart?.update(
            { series: [modulator.valueLog] },
            {
              axisX: { showLabel: false, showGrid: false },
              axisY: {
                high: Math.ceil(Math.max(...modulator.valueLog)),
                low: Math.floor(Math.min(...modulator.valueLog)),
                showGrid: false,
              },
            },
          );
        }
      };
    }
  }

  render(): Element {
    this.setupHook();

    const state: ModulatorState = this.bindingData[this.bindingKeys[0]];
    const modulator = (
      DataStore.getInstance().getStore(
        "instances.editorScene.modulators",
      ) as IModulator[]
    ).find((modulator) => modulator.id === state.id);
    let value = 0;
    if (modulator) {
      value = modulator?.value ?? 0;
    }
    const active =
      state.id === DataStore.getInstance().getStore("activeThingId")
        ? "active"
        : "";

    if (active === "active") {
      keyboardShortcuts.register({
        key: "Delete",
        action: () => this.handleCloseClick(),
        description: "Remove Layer",
      });
    }

    this.valueRenderer = <div>{value.toFixed(2)}</div>;
    return (
      <div className={`modulatorItem ${active}`}>
        <div className="header">
          <div
            className="title"
            onclick={() => {
              this.handleClick();
            }}
          >
            {state.name}
          </div>
          <span onclick={() => this.handleVisibleClick()}>
            {state.running ? IconPause() : IconPlay()}
          </span>
          <div className="icons">
            <span onclick={() => this.handleDuplicateClick()}>
              {IconDuplicate()}
            </span>
            <span onclick={() => this.handleCloseClick()}>{IconClose()}</span>
          </div>
        </div>
        {this.valueRenderer}
        {active === "active" ? (
          <>
            <div className="chartContainer" id={`chart_${state.id}`}></div>
            <div className="settings">
              {MODULATOR_SETTINGS[state.type].map((setting) => (
                <div>
                  <span>{setting.field}: </span>
                  <GenericInputComponent
                    binding={`editorScene.modulators.!${state.id},editorScene.modulators,editorScene.signals`}
                    setting={setting}
                    owner="editorScene.modulators"
                  />
                </div>
              ))}
            </div>
          </>
        ) : (
          <></>
        )}
      </div>
    );
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    keyboardShortcuts.unregister({ key: "Delete" });
  }

  afterRender() {
    const state: ModulatorState = this.bindingData[this.bindingKeys[0]];
    const modulator = (
      DataStore.getInstance().getStore(
        "instances.editorScene.modulators",
      ) as IModulator[]
    ).find((modulator) => modulator.id === state.id)!;
    const active =
      state.id === DataStore.getInstance().getStore("activeThingId")
        ? "active"
        : "";
    if (active === "active") {
      this.chart = new LineChart(
        `#chart_${state.id}`,
        {
          series: [modulator.valueLog],
        },
        {
          axisX: { showLabel: false, showGrid: false },
          axisY: {
            high: Math.max(...modulator.valueLog),
            low: Math.min(...modulator.valueLog),
            showGrid: false,
          },
        },
      );
    }
  }

  handleClick() {
    console.log("click");
    const state: ModulatorState = this.bindingData[this.bindingKeys[0]];
    executeCommand(new ActivateThingCommand(state.id));
  }

  handleVisibleClick() {
    const state: ModulatorState = this.bindingData[this.bindingKeys[0]];
    executeCommand(new ToggleModulatorCommand(state.id));
  }

  handleDuplicateClick() {
    const state: ModulatorState = this.bindingData[this.bindingKeys[0]];
    executeCommand(new DuplicateModulatorCommand(state.id));
  }

  handleCloseClick() {
    const state: ModulatorState = this.bindingData[this.bindingKeys[0]];
    executeCommand(new RemoveModulatorCommand(state));
  }
}

export function ModulatorItemComponent(props: { binding?: string }): Element {
  return new ModulatorItem(props);
}
customElements.define("modulator-item", ModulatorItem);
