// 开机启动：系统的登录项，托盘菜单与设置共用。
import { signal } from "nsh";
import { Application } from "nsh/desktop";

const enabled = signal(false);
export const launchAtLogin = () => enabled();
const refresh = () => Application.launchAtLogin().then((v) => enabled.set(v));
refresh().catch(() => {});

export function setLaunchAtLogin(next: boolean) {
  enabled.set(next);
  Application.setLaunchAtLogin(next).catch(() => refresh().catch(() => enabled.set(!next)));
}
