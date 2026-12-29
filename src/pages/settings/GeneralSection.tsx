import { View } from "nsh";
import { launchAtLogin, setLaunchAtLogin } from "../../launch";
import { formatHotkey, MOUSE_BUTTON_LABEL, settings, updateSettings } from "../../settings";
import { setSettingsSection } from "../../store/nav";
import { Button, Group, Row, SectionTitle } from "../../ui";
import { SwitchRow } from "./SwitchRow";

export function GeneralSection() {
  return (
    <View class="gap-5">
      <SectionTitle level="page" title="常规" />
      <Group>
        <SwitchRow
          testID="launch-at-login"
          label="开机启动"
          checked={launchAtLogin()}
          onChange={setLaunchAtLogin}
          description="登录 Windows 后自动在托盘中运行。"
        />
        <SwitchRow
          testID="review-reminder"
          label="复习提醒"
          checked={settings().reviewReminder}
          onChange={(reviewReminder) => updateSettings((s) => ({ ...s, reviewReminder }))}
          description="有单词需要复习时发出通知，每天最多两次。"
        />
      </Group>
      <Group title="当前操作方式" trailing={
        <Button size="sm" testID="edit-capture" variant="ghost" label="修改" onPress={() => setSettingsSection("capture")} />
      }>
        <Row label="划词翻译" description={`选中文字后，长按鼠标${MOUSE_BUTTON_LABEL[settings().mouseButton]} ${settings().longPressDelay} 毫秒。`} />
        <Row label="截图翻译" description={settings().shot.hotkey === "none"
          ? "从托盘菜单选择「截图」。"
          : `按 ${formatHotkey(settings().shot.hotkey)} 框选区域，再选择「翻译」。`} />
      </Group>
    </View>
  );
}
