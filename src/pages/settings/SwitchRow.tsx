import { patchSettings, settings, type Settings } from "../../settings";
import { Row, Segmented, Switch } from "../../ui";

type Props = { label: string; description?: string; testID?: string };

export const SwitchRow = (props: Props & { checked: boolean; onChange: (v: boolean) => void }) => (
  <Row label={props.label} description={props.description}>
    <Switch testID={props.testID} accessibilityLabel={props.label} checked={props.checked} onChange={props.onChange} />
  </Row>
);

/** 直接改一项设置的开关 */
export const SettingSwitch = (props: Props & { name: "autoUpdate" | "debugLog" | "reviewReminder" }) => (
  <SwitchRow {...props} checked={settings()[props.name]} onChange={(v) => patchSettings({ [props.name]: v })} />
);

/** 直接改一项设置的单选分段；options 是 [值, 名称] */
export const SettingChoice = (props: Props & {
  name: "theme" | "popupFontSize" | "popupWidth";
  options: [value: string, label: string][];
  accessibilityLabel?: string;
}) => (
  <Row label={props.label}>
    <Segmented
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      options={props.options.map(([value, label]) => ({ value, label }))}
      value={settings()[props.name]}
      onChange={(v) => patchSettings({ [props.name]: v } as Partial<Settings>)}
    />
  </Row>
);
