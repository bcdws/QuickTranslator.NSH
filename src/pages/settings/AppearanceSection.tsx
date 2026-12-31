import { Text, View } from "nsh";
import { settings } from "../../settings";
import { THEME_OPTIONS } from "../../theme";
import { Group, PaperGrain, PaperGrid, SectionTitle } from "../../ui";
import { READING_SERIF } from "../../ui/fonts";
import { POPUP_FONT, POPUP_MAX_WIDTH, popupLineHeight } from "../../ui/popupStyle";
import { SettingChoice } from "./SwitchRow";

export function AppearanceSection() {
  const width = () => POPUP_MAX_WIDTH.word[settings().popupWidth];
  const px = () => POPUP_FONT[settings().popupFontSize];
  const textStyle = () => ({ fontSize: px(), lineHeight: popupLineHeight(px()) });
  return (
    <View class="gap-5">
      <SectionTitle level="page" title="外观" />
      <Group>
        <SettingChoice testID="theme-select" label="主题" name="theme" options={THEME_OPTIONS} />
      </Group>
      <Group
        title="查词弹框"
        footer={`弹框随内容调整大小。单词和短语最宽 ${width()} pt，长文本最宽 ${POPUP_MAX_WIDTH.text[settings().popupWidth]} pt。`}
      >
        <SettingChoice testID="popup-font" label="正文字号" accessibilityLabel="弹框字号" name="popupFontSize"
          options={[["sm", "小"], ["md", "标准"], ["lg", "大"], ["xl", "特大"]]} />
        <SettingChoice testID="popup-width" label="最大宽度" accessibilityLabel="弹框宽度" name="popupWidth"
          options={[["narrow", "窄"], ["normal", "标准"], ["wide", "宽"]]} />
      </Group>
      <View class="gap-2">
        <Text class="px-3 text-xs font-medium text-muted-foreground">弹框预览</Text>
        <View testID="popup-preview" class="w-full self-center overflow-hidden rounded-(--radius-lg) bg-paper p-4 inset-ring inset-ring-input" style={{ maxWidth: width() }}>
          <PaperGrain />
          <PaperGrid />
          <Text class="text-ink" style={{ fontFamily: READING_SERIF, fontSize: 22, lineHeight: 30 }}>autumn</Text>
          <Text class="text-ink-muted" style={{ fontFamily: READING_SERIF, fontSize: 13, lineHeight: 18 }}>/ˈɔːtəm/</Text>
          <View class="my-2 h-px bg-rule" />
          <View class="flex-row gap-3">
            <Text class="text-ink-muted" style={{ ...textStyle(), fontFamily: READING_SERIF, fontStyle: "italic" }}>n.</Text>
            <Text testID="preview-definition" class="text-ink" style={textStyle()}>秋天，秋季</Text>
          </View>
          <Text class="mt-2 text-ink" style={{ ...textStyle(), fontFamily: READING_SERIF }}>The leaves turn golden in autumn.</Text>
          <Text class="text-ink-muted" style={{ ...textStyle(), fontSize: px() - 1 }}>秋天，树叶变成了金黄色。</Text>
        </View>
      </View>
    </View>
  );
}
