// 开机启动（旧版 SelfStarting.cs 写注册表 Run 键）：系统的登录项，托盘菜单与设置共用。
import { signal } from "nsh";
import { Application } from "nsh/desktop";

const enabled = signal(false);
Application.launchAtLogin()
  .then((v) => enabled.set(v))
  .catch(() => {});

export const launchAtLogin = () => enabled();
export function setLaunchAtLogin(next: boolean) {
  enabled.set(next);
  Application.setLaunchAtLogin(next).catch(() =>
    Application.launchAtLogin()
      .then((v) => enabled.set(v))
      .catch(() => enabled.set(!next))
  );
}
