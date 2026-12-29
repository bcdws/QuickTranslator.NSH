import { Row, Switch } from "../../ui";

export function SwitchRow(props: { label: string; description?: string; checked: boolean; onChange: (v: boolean) => void; testID?: string }) {
  return (
    <Row label={props.label} description={props.description}>
      <Switch testID={props.testID} accessibilityLabel={props.label} checked={props.checked} onChange={props.onChange} />
    </Row>
  );
}
