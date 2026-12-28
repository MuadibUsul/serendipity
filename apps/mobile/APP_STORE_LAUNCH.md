# Apple App Store / TestFlight / Google Play / Web 上线清单（Serendip）

## 1. Windows 一键打包 iOS TestFlight 真机测试指南（立即可用）

由于本地环境为 Windows（无需本地安装 macOS / Xcode），本项目已完整配置 **Expo EAS Cloud Build + EAS Submit** 云端 iOS 编译、自动证书签名与 TestFlight 自动上传。

### 1.1 只需在终端依次运行以下 3 条命令

打开 Windows PowerShell 或终端，执行：

```powershell
# 第 1 步：登录你的 Expo 账号（本机已全局安装 eas-cli 20.3.0；若尚未注册可在 https://expo.dev 免费注册）
eas login

# 第 2 步：进入移动端目录并绑定 Expo 云端项目 ID（首次运行会自动写入 app.json 的 extra.eas.projectId）
cd e:\Codes\serendipity\apps\mobile
eas project:init

# 第 3 步：云端编译 iOS 正式 IPA 并自动提交至 Apple TestFlight！
npm run ios:testflight
```

> **交互式 Apple 签名提示说明（首次运行仅需 1 分钟）**：
>
> - 执行 `npm run ios:testflight`（即 `eas build --platform ios --profile testflight --auto-submit`）时，终端会提示你输入 **Apple Developer 账号（Apple ID + 双重认证验证码 2FA）**。
> - EAS 会自动在 Apple Developer 后台为你注册 Bundle ID `app.serendip.ios`、开启 `Push Notifications` 权限、生成 Distribution 证书与 Provisioning Profile，并在云端 macOS M 系列构建机上完成编译后直接推送至 **App Store Connect → TestFlight**。
> - 编译与 Apple 处理完成后（约 15–25 分钟），在你的 iPhone 上从 App Store 下载 **TestFlight** App，即可直接点击「安装」在真机体验 Serendip！

### 1.2 `testflight` 与 `production` 双模式机制说明

- **`testflight` 模式（开箱即用真机预览 + 无缝切换线上后端）**：
  - `eas.json` 的 `testflight` 配置支持显式真机交互预览开关（`EXPO_PUBLIC_APP_ENV="testflight"` + `EXPO_PUBLIC_TESTFLIGHT_DEMO="true"`，`EXPO_PUBLIC_MOCK_STATE="booked"`）。
  - 在 iPhone TestFlight 安装打开后，可通过一键 AI 配对、粘贴 ChatGPT/Claude JSON，或通过 `Other ways to connect -> Sign in with phone` 输入测试手机号与演示验证码 **`000000`** 完整体验：AI 接入、静默寻找状态、公共书店咖啡馆邀约与见面暗号、到店 6 位签到码核销、会后 5 秒微反馈、双向交换联系方式及隐私授权中心。
  - **一旦后端 HTTPS 域名部署上线**：只需在 `apps/mobile/eas.json` 的 `build.testflight.env` 中设置 `"EXPO_PUBLIC_API_URL": "https://api.meetserendip.com"`（或通过 `eas env:create` 注入），`EXPO_PUBLIC_API_URL` 会自动优先生效并强制校验公网 `https://`，直连真实后端服务。
- **`production` 模式（App Store 正式上架零 Mock 铁律）**：
  - `EXPO_PUBLIC_APP_ENV="production"` 永远强制要求公网 `https://` `EXPO_PUBLIC_API_URL`，**100% 忽略并阻断** `EXPO_PUBLIC_TESTFLIGHT_DEMO`、`EXPO_PUBLIC_ALLOW_SANDBOX`、`localhost`、内网 IP 与任何本地 Mock 回退。

---

## 2. 工程侧已就绪与 Apple ITMS 防拒审加固项

- **`apps/mobile/assets/icon.png`（消除 `ITMS-90022` / `ITMS-90704` / `ITMS-90717` 与 HIG 4.0 黑边拒审）**：
  - 精确 **1024×1024 像素**、**24-bit 不透明 RGB PNG（`Format24bppRgb`，零 Alpha 透明通道）**、全出血满铺设计，适配 iOS 系统超椭圆遮罩与中性美术馆象牙白 `#faf8f5` 启动屏（`gallery_ivory`）。
- **`apps/mobile/app.json`**：
  - 已配置 `version: "1.0.0"`、`scheme: "serendip"`、iOS `bundleIdentifier: "app.serendip.ios"`（显示名 `Serendip`）、`ITSAppUsesNonExemptEncryption: false`（**TestFlight 构建免除每次手动点击出口合规加密问卷**）。
  - **App Transport Security（ATS）加固**：显式声明 `NSAllowsArbitraryLoads: false` 与 `NSAllowsLocalNetworking: true`，正式包强制全程 HTTPS/TLS，同时兼容本地开发调试。
  - **iOS 最小权限与隐私清单（iOS 17+ Privacy Manifest）**：已移除麦克风与语音识别权限（零 `NSMicrophoneUsageDescription` / `NSSpeechRecognitionUsageDescription`，避免冗余权限被拒审），仅保留 `NSLocationWhenInUseUsageDescription` 前台粗略位置说明，以及 `ios.privacyManifests`（`NSPrivacyTracking: false` 与 `CA92.1` / `C617.1` / `35F9.1`，避免 `ITMS-91053` 拒审）。
  - **Android 最小权限加固**：仅声明 `ACCESS_COARSE_LOCATION`，并通过 `blockedPermissions` 显式阻断 `android.permission.RECORD_AUDIO`、广告标识符 `AD_ID`、媒体相册、精确/后台定位、通讯录与外部存储权限。
- **`apps/mobile/eas.json`**：
  - `appVersionSource: "remote"` + `autoIncrement: true`，云端自动递增 iOS `CFBundleVersion`（`buildNumber`）与 Android `versionCode`，避免重复构建号导致 `ITMS-90189` 上传失败。
- **应用商店审核红线能力已内置**：
  - **Guideline 1.2（社交/UGC 安全）**：内置一键举报、屏蔽与紧急安全暂停入口。
  - **Guideline 5.1.1(v)（账号注销与数据可携）**：在 `••• Account -> Privacy & data` 内支持分项撤回授权、一键导出个人数据快照（JSON）与永久注销账号申请。
  - **Guideline 3.1.1（支付合规）**：线下真实咖啡馆/书店双人套餐各自 AA 预订属于真实世界线下消费（Physical Goods & Services Outside the App），合规使用 Stripe Checkout；如后续新增纯虚拟权益，须接入 StoreKit 2 / Google Play Billing。
  - **Guideline 4.8（登录合规）**：支持免登录 AI 配对认领与手机号验证码登录，无第三方社交账号登录依赖。

---

## 3. 正式提审 App Store / Google Play 前需补齐的外部元数据

1. **Apple Developer Program 账号**（$99/年）与 **Google Play Console 开发者账号**：
   - Apple 侧由 `eas build` 自动注册 `app.serendip.ios` 并关联 Push Notifications Capability（上传 APNs Key `.p8` 至 Expo Push Credentials 即可开启远程推送）。
   - Google Play Console 创建包名 `app.serendip.android` 并配置 FCM 推送凭据。
2. 在 **App Store Connect** 填写商店元数据：
   - 年龄分级：**17+（约会与社交类应用硬性要求）**；
   - 隐私营养标签（Privacy Nutrition Labels）：手机号（可选账号认证）、粗略位置（仅门店推荐与到店核销；**零音频/麦克风采集**）；
   - **审核专用测试账号**：在「App Review 备注」中附上 `Other ways to connect -> Enter claim code` 审核认领码或测试手机号 `+1 (415) 555-2671` 与固定验证码说明；
   - 隐私政策 URL（`https://meetserendip.com/privacy.html`）、用户协议 URL（`https://meetserendip.com/terms.html`）与技术支持 URL（`https://meetserendip.com/support.html`）。

---

## 4. 全部打包与发布命令速查

```powershell
# 1. 提交前在仓库根目录执行完整质量门禁
npm run check

# 2. iOS TestFlight 真机测试包（云端构建 + 自动上传 TestFlight）
cd apps/mobile
npm run ios:testflight

# 3. iOS App Store 正式生产包（须确保 https://api.meetserendip.com 已上线）
eas build --platform ios --profile production --auto-submit

# 4. Android Google Play (AAB) 正式包构建
npm run android:play

# 5. Web 端静态资源导出
$env:EXPO_PUBLIC_APP_ENV="production"; $env:EXPO_PUBLIC_API_URL="https://api.meetserendip.com"; npm run export:web
```
