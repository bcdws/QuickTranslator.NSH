// 无头测试的入口（App.test.tsx 的弹框用例）：真机上弹框由长按取词（helper.exe）或截图翻译（shot.exe）打开，
// 这两个宿主进程无头跑不了。这里的主窗口和 App 的一样（设置入口 id:open-settings），另加一个按钮
// id:open-popup 把剪贴板里的文字交给同一个 openPopup——弹框之后的查询与渲染和真机完全相同。
import { Clipboard, mount, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { Button, HIDDEN_TITLE_BAR, WindowFrame } from "../src/ui";
import { MainWindow } from "../src/pages/MainWindow";
import { SettingsPage } from "../src/pages/SettingsPage";
import { isSettingsOpen, openSettings, setSettingsOpen } from "../src/store/nav";
import { loadSettings } from "../src/settings";
import { loadLibrary } from "../src/store/library";
import { loadUsage } from "../src/store/usage";
import { openPopup } from "../src/popupWindow";

function openPopupFromClipboard() {
  void Clipboard.readText().then((text) => {
    if (text.trim()) openPopup(text.trim(), null, () => {});
  });
}

function HarnessRoot() {
  return (
    <>
      <Window id="main" title="Quick Translator" defaultSize={{ width: 460, height: 620 }} titleBar={HIDDEN_TITLE_BAR}>
        <WindowFrame title="Quick Translator">
          <View class="flex-1">
            <MainWindow onOpenSettings={() => openSettings()} />
            <View class="flex-row items-center gap-2 p-2">
              <Text class="text-xs text-muted-foreground">测试：</Text>
              <Button testID="open-popup" size="sm" label="用剪贴板打开弹框" onPress={openPopupFromClipboard} />
            </View>
          </View>
        </WindowFrame>
      </Window>
      <Window
        id="settings"
        title="设置"
        open={isSettingsOpen()}
        onOpenChange={(e) => setSettingsOpen(e.open)}
        defaultSize={{ width: 640, height: 560 }}
        titleBar={HIDDEN_TITLE_BAR}
      >
        <WindowFrame title="设置">
          <SettingsPage />
        </WindowFrame>
      </Window>
    </>
  );
}

Promise.all([loadSettings(), loadLibrary(), loadUsage()]).finally(() => mount(HarnessRoot));
