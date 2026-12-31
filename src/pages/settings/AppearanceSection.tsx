import { Text, View } from "nsh";
import { settings, updateSettings, type PopupFontSize, type PopupWidth, type ThemeName } from "../../settings";
import { THEME_OPTIONS } from "../../theme";
import { Group, PaperGrain, PaperGrid, Row, SectionTitle, Segmented } from "../../ui";
import { READING_SERIF } from "../../ui/fonts";
import { POPUP_FONT, POPUP_MAX_WIDTH, popupLineHeight } from "../../ui/popupStyle";

const FONT_OPTIONS = [
  { value: "sm", label: "小" },
  { value: "md", label: "标准" },
  { value: "lg", label: "大" },
  { value: "xl", label: "特大" },
];
const WIDTH_OPTIONS = [
  { value: "narrow", label: "窄" },
  { value: "normal", label: "标准" },
  { value: "wide", label: "宽" },
];

export function AppearanceSection() {
  const width = () => POPUP_MAX_WIDTH.word[settings().popupWidth];
  const px = () => POPUP_FONT[settings().popupFontSize];
  const textStyle = () => ({ fontSize: px(), lineHeight: popupLineHeight(px()) });
  return (
    <View class="gap-5">
      <SectionTitle level="page" title="外观" />
      <Group>
        <Row label="主题">
          <Segmented testID="theme-select" accessibilityLabel="主题" options={THEME_OPTIONS}
            value={settings().theme} onChange={(v) => updateSettings((s) => ({ ...s, theme: v as ThemeName }))} />
        </Row>
      </Group>
      <Group
        title="查词弹框"
        footer={`弹框随内容调整大小。单词和短语最宽 ${width()} pt，长文本最宽 ${POPUP_MAX_WIDTH.text[settings().popupWidth]} pt。`}
      >
        <Row label="正文字号">
          <Segmented testID="popup-font" accessibilityLabel="弹框字号" options={FONT_OPTIONS}
            value={settings().popupFontSize} onChange={(v) => updateSettings((s) => ({ ...s, popupFontSize: v as PopupFontSize }))} />
        </Row>
        <Row label="最大宽度">
          <Segmented testID="popup-width" accessibilityLabel="弹框宽度" options={WIDTH_OPTIONS}
            value={settings().popupWidth} onChange={(v) => updateSettings((s) => ({ ...s, popupWidth: v as PopupWidth }))} />
        </Row>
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
