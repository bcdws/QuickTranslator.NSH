import { computed, Text, View } from "nsh";
import { aiConfigured } from "../ai";
import { ordinaryOptions } from "../providers";
import { openSettings } from "../store/nav";
import { Button } from "../ui";

// 仅在没有任何可显示的服务时出现。配置好了也由用户主动重试，不自动发送上次的查询。
export function ServiceHelp(props: { query: string; retry: () => void }) {
  const options = computed(() => ordinaryOptions(props.query));
  const needsModel = () => options().needsModel;
  const ready = () => aiConfigured() || options().available.length > 0;
  return (
    <View testID="service-help" class="items-start gap-2 py-2">
      <Text class="text-sm text-muted-foreground">
        {ready() ? "翻译服务已更新，可以重新查询。" : needsModel() ? "这段文字较长，需要配置模型才能翻译。" : "当前没有可用的翻译服务。"}
      </Text>
      <Button
        testID="service-action"
        size="sm"
        label={ready() ? "重新查询" : needsModel() ? "去配置模型" : "去配置翻译服务"}
        onPress={() => ready() ? props.retry() : openSettings(needsModel() ? "ai" : "providers")}
      />
    </View>
  );
}
