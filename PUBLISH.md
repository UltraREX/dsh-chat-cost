# 发布清单：dsh-chat-cost

> 目标：GitHub `UltraREX/dsh-chat-cost` → npm `dsh-chat-cost-cn` → DSH Market 收录。
>
> 如果你不是 UltraREX，先在本目录执行（macOS）：
>
> ```sh
> grep -rl 'UltraREX' --exclude-dir=.git . | xargs sed -i '' 's/UltraREX/你的GitHub用户名/g'
> ```
>
> 然后重新跑测试。

## 0. 名称说明

- GitHub 仓库 / 展示名：`dsh-chat-cost`，中文显示名「本轮费用」。
- npm 包名：`dsh-chat-cost-cn`。`dsh-chat-cost` 在 npm 上已被 `igormel81` 占用（同类插件，0.6.11），不能用。
- 以后想换成 `@你的npm用户名/dsh-chat-cost`，改三处并重新发版：
  - `package.json` 的 `name`
  - `cordis.patch.yml` 的 `name`
  - `client.js` 的 `id`

## 1. 创建 GitHub 仓库（本机没有 gh CLI）

1. 打开 https://github.com/new ，仓库名填 `dsh-chat-cost`，**不要**勾选 README / .gitignore / license（本地已有）。
2. 本机已初始化 git 并提交；添加远程并推送：

```sh
git remote add origin git@github.com:UltraREX/dsh-chat-cost.git
git push -u origin main
```

没有配置 SSH 的话，用 HTTPS：

```sh
git remote add origin https://github.com/UltraREX/dsh-chat-cost.git
git push -u origin main
```

3. 仓库页点 About 右侧齿轮：
   - Description：`DeepSeek Harness 插件：逐轮 / 会话费用（人民币，官方峰谷价），本地计算`
   - Website 留空
   - Topics：`dsh-plugin`、`deepseek-harness`、`dsh`、`cost`、`token-usage`
4. 可选：Releases → Draft a new release → tag `v1.1.0`，标题 `1.1.0`。

## 2. 发布前自检

```sh
node --test test/          # 34 项应全过
npm pack --dry-run         # 应包含 10 个文件（多一个 LICENSE）
```

可选：安装一次验证：

```sh
dsh plugin --profile web add github:UltraREX/dsh-chat-cost
```

重启 DSH，在 **Settings → Plugins** 启用「本轮费用」，确认回复下方出现金额；验证完可移除：

```sh
dsh plugin --profile web remove dsh-chat-cost-cn
```

> 注意：`dsh plugin` 只是把参数转发给 profile 目录的 pnpm；`remove` 用包名。

## 3. npm（可选，等账号）

现在没有 npm 账号也能先发 GitHub；等要一键 `dsh plugin add dsh-chat-cost-cn` 时再做。

1. 注册 https://www.npmjs.com/signup ；用户名建议与 GitHub 一致（若被占用就换）。
2. 注册后开启 2FA（npm 发布时需要 OTP）。
3. 本机：

```sh
npm login
npm publish --access public
npm view dsh-chat-cost-cn version
```

4. 发布后把 README 安装段改成：

```sh
dsh plugin --profile web add dsh-chat-cost-cn
```

5. 本机 npm 缓存有 root 文件，若报 `EPERM`：

```sh
sudo chown -R $(id -u):$(id -g) ~/.npm
```

## 4. 提交 DSH Market

方式一（自动）：仓库已打 `dsh-plugin` topic，等每日 06:00 的自动管道收录。

方式二（更快，推荐）：打开
https://github.com/2BingLing/dsh-market/issues/new?template=submit_plugin.md
标题填 `[提交插件] 本轮费用（dsh-chat-cost）`，正文直接粘贴：

```text
- **GitHub 仓库地址**：https://github.com/UltraREX/dsh-chat-cost
- **插件类型**：cordis-plugin
- **一句话简介**：在 DSH 每条已完成回复下方显示本轮人民币费用，并在会话标题旁显示整段会话累计花费；按官方峰谷价与法定节假日计算，包含子智能体费用。
- **作者自述简介**：[完全本地计算，不发送数据、不产生额外模型请求。支持高峰/空闲价、2026 年法定节假日、子智能体与 fork 会话；点击金额可看计价时段、token 分桶与单价来源。]
- **是否已打 dsh-plugin 相关 topic**：已打 `dsh-plugin`、`deepseek-harness`、`dsh`
```

提交后次日 06:00 处理；通过会自动回复并关闭 issue。

## 5. 收录后

- 搜 `dsh-chat-cost` 确认卡片；可挂收录徽章：
  https://github.com/2BingLing/dsh-market/blob/master/PLUGIN-BADGE.md
- 简介 / 安装命令有误 → 数据修正 issue：
  https://github.com/2BingLing/dsh-market/issues/new?template=data_fix.md
- 同名插件很多（已有十几个 `dsh-turn-cost`），简介和作者自述写清楚差异。

## 6. 版本发布流程（以后）

```sh
npm version patch   # 或 minor / major
node --test test/
git push --follow-tags
npm publish
```
