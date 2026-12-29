import { signal, Text, View } from "nsh";
import { aiConfigured } from "../../ai";
import { ordinaryEnabled as enabled, ordinaryReady, providerLabel } from "../../providers";
import { settings, setProviderEnabled, updateSettings } from "../../settings";
import { setSettingsSection } from "../../store/nav";
import { Badge, Button, Field, Group, Row, SectionTitle, Switch, TextField } from "../../ui";

type Ordinary = "youdao" | "baidu";
type Credentials = { key: string; secret: string };

function saved(id: Ordinary): Credentials {
  const { baidu, youdao } = settings();
  return id === "baidu"
    ? { key: baidu.appId, secret: baidu.secretKey }
    : { key: youdao.appKey, secret: youdao.appSecret };
}

function createCredentials(id: Ordinary) {
  const edit = signal<Credentials | null>(null);
  const value = () => edit() ?? saved(id);
  const set = (patch: Partial<Credentials>) => {
    const next = { ...value(), ...patch };
    const current = saved(id);
    edit.set(next.key === current.key && next.secret === current.secret ? null : next);
  };
  const dirty = () => !!edit();
  const reset = () => edit.set(null);
  const incomplete = () => !!value().key.trim() !== !!value().secret.trim();
  const apply = () => {
    if (!dirty() || incomplete()) return;
    const key = value().key.trim();
    const secret = value().secret.trim();
    updateSettings((s) => id === "baidu"
      ? { ...s, baidu: { appId: key, secretKey: secret } }
      : { ...s, youdao: { appKey: key, appSecret: secret } });
    reset();
  };
  return { value, set, dirty, reset, incomplete, apply };
}

// 收起或切换服务只改变展开状态。两个服务可以有独立草稿，互不覆盖。
export function createProvidersDraft() {
  const youdao = createCredentials("youdao");
  const baidu = createCredentials("baidu");
  const drawer = signal<Ordinary | null>(null);
  return {
    youdao, baidu, drawer,
    dirty: () => youdao.dirty() || baidu.dirty(),
    reset: () => {
      youdao.reset();
      baidu.reset();
      drawer.set(null);
    },
  };
}

type SectionProps = { draft: ReturnType<typeof createProvidersDraft>; toast: (text: string) => void };

function OrdinaryRow(props: SectionProps & { id: Ordinary }) {
  const id = props.id;
  const baidu = id === "baidu";
  const d = props.draft[id];
  const name = providerLabel(id);
  const keyLabel = baidu ? "APP ID" : "appKey";
  const secretLabel = baidu ? "密钥" : "appSecret";
  const drawer = props.draft.drawer;
  const open = () => drawer() === id;
  const source = () => baidu ? "百度翻译开放平台" : saved(id).key && saved(id).secret ? "有道智云" : "免费接口";
  const status = () => !ordinaryReady(id) ? "待配置" : !enabled(id) ? "已关闭" : "可用";
  const toggle = () => drawer.set(open() ? null : id);
  return (
    <Row testID={`provider-row-${id}`} stacked>
      <View class="flex-row items-center gap-2">
        <View class="flex-1 gap-1">
          <View class="flex-row flex-wrap items-center gap-2">
            <Text class="text-sm text-foreground">{name}</Text>
            <Badge label={status()} tone={enabled(id) ? "success" : "neutral"} />
          </View>
          <Text class={d.dirty() ? "text-xs text-warning" : "text-xs text-muted-foreground"}>
            {d.dirty() ? "凭证尚未应用" : source()}
          </Text>
        </View>
        <Button
          testID={`provider-config-${id}`}
          label={open() ? "收起" : ordinaryReady(id) ? "配置" : "去配置"}
          accessibilityLabel={`${open() ? "收起" : "配置"}「${name}」`}
          variant="ghost" size="sm" onPress={toggle}
        />
        <If when={ordinaryReady(id)}>
          <Switch testID={`provider-${id}`} accessibilityLabel={`启用「${name}」`}
            checked={enabled(id)} onChange={(v) => setProviderEnabled(id, v)} />
        </If>
      </View>
      <If when={open()}>
        <View testID={`${id}-fields`} class="gap-3 pt-1 pb-1">
          <Text class="text-xs text-muted-foreground">
            {baidu
              ? "在 fanyi-api.baidu.com 申请通用翻译 API。清空两项并应用即可移除凭证。"
              : "可选填 ai.youdao.com 的应用凭证。清空两项并应用后使用免费接口。"}
          </Text>
          <Field label={keyLabel}>
            <TextField testID={baidu ? "baidu-appid" : "youdao-appkey"} accessibilityLabel={keyLabel}
              mono value={d.value().key} onChange={(key) => d.set({ key })} />
          </Field>
          <Field label={secretLabel} description={d.incomplete()
            ? `还需填写 ${d.value().key.trim() ? secretLabel : keyLabel} 才能应用。`
            : undefined}>
            <TextField testID={baidu ? "baidu-secret" : "youdao-appsecret"} accessibilityLabel={secretLabel}
              mono secret value={d.value().secret} onChange={(secret) => d.set({ secret })} />
          </Field>
          <View class="flex-row justify-end gap-2">
            <Button testID={`${id}-cancel`} size="sm" variant="ghost" label="取消" onPress={() => {
              d.reset();
              drawer.set(null);
            }} />
            <Button testID={`${id}-apply`} size="sm" variant="primary" label="应用"
              disabled={!d.dirty() || d.incomplete()} onPress={() => {
                d.apply();
                drawer.set(null);
                props.toast(`已应用${name}配置`);
              }} />
          </View>
        </View>
      </If>
    </Row>
  );
}

export function ProvidersSection(props: SectionProps) {
  const canEnable = () => settings().disabledProviders.some(ordinaryReady);
  const enableReady = () => updateSettings((s) => ({
    ...s, disabledProviders: s.disabledProviders.filter((id) => !ordinaryReady(id)),
  }));
  return (
    <View class="gap-5">
      <SectionTitle level="page" title="翻译服务" />
      <If when={!enabled("youdao") && !enabled("baidu") && !aiConfigured()}>
        <Text testID="providers-unavailable" class="text-sm text-warning">
          当前没有可用的翻译服务。开启有道即可查词，翻译长文本需配置 AI 模型。
        </Text>
      </If>
      <Group
        title="普通翻译"
        footer="短文本会随机使用一个可用服务。开启有道后，单词音标、例句和词典释义也由有道提供。"
        trailing={<If when={canEnable()}><Button size="sm" variant="ghost" label="启用所有可用服务" onPress={enableReady} /></If>}
      >
        <OrdinaryRow id="youdao" draft={props.draft} toast={props.toast} />
        <OrdinaryRow id="baidu" draft={props.draft} toast={props.toast} />
      </Group>
      <Group title="AI 翻译" footer="配置后与普通服务同时查询。超过 20 个词或超出普通服务长度限制时，只使用 AI。">
        <Row testID="provider-row-ai" label={aiConfigured() ? "已配置" : "待配置"}
          description={aiConfigured() ? settings().ai.model : "配置模型后可翻译长文本。"}>
          <Button testID="provider-config-ai" size="sm" variant="ghost"
            label={aiConfigured() ? "管理模型" : "去配置"} onPress={() => setSettingsSection("ai")} />
        </Row>
      </Group>
    </View>
  );
}
