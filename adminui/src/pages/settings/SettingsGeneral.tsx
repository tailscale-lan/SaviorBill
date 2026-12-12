import { useTranslation } from "react-i18next"
import { SettingsSection } from "./SettingsSection"

/**
 * «Основное» — настройки, которые реально приходится трогать, без похода в
 * Raw-редактор и знания точных ключей. Каждая секция — карточка со своей
 * кнопкой сохранения (появляется только при изменении).
 *
 * Валюта и курсы живут на отдельной вкладке (`/settings/currency`) — там
 * своя логика с источниками и проверкой, в общий список она не помещается.
 *
 * Раскладка — CSS-колонки: на широком экране карточки встают в два столбца и
 * заполняют место справа, на узком схлопываются в один.
 */
export function SettingsGeneral() {
  const { t: tr } = useTranslation()
  return (
    <div className="columns-1 gap-4 xl:columns-2 [&>*]:break-inside-avoid">
      <SettingsSection
        title={tr("common:security")}
        fields={[
          {
            key: "auth.registration_enabled",
            label: tr("settings:userSignUp"),
            kind: "switch",
            hint: tr("settings:allowNewUsersToSignUpByThemselves"),
          },
          {
            key: "auth.registration.email_required",
            label: tr("settings:signUpByEmail"),
            kind: "switch",
            hint: tr("settings:emailIsRequiredTheLoginIsGeneratedFrom"),
          },
          {
            key: "auth.verify.send_on_register",
            label: tr("settings:sendACodeRightAfterSignUp"),
            kind: "switch",
            hint: tr("settings:usersCanSkipItAndVerifyLaterIn"),
          },
          {
            key: "plugins.guards.fail_closed",
            label: tr("settings:denyWhenAPluginCheckFails"),
            kind: "switch",
            hint: tr("settings:whenAnAntiAbusePluginFailsOrDoes"),
          },
          {
            key: "auth.2fa.required_for_admin",
            label: tr("settings:mandatory2FAForAdmins"),
            kind: "switch",
            hint: tr("settings:rolesWithPanelAccessCannotPerformAnyActions"),
          },
          {
            key: "auth.2fa.email_reset_enabled",
            label: tr("settings:2faResetWithACodeFromEmail"),
            kind: "switch",
            hint: tr("settings:allowUsersWithAConfirmedEmailToReset"),
          },
          {
            key: "auth.security_mail.first_verified_only",
            label: tr("settings:securityEmailsOnlyToTheFirstEmail"),
            kind: "switch",
            hint: tr("settings:sendPasswordResetAnd2FACodesOnlyTo"),
          },
          {
            key: "auth.lockout.max_attempts",
            label: tr("settings:signInAttemptsBeforeABlock"),
            kind: "number",
            hint: tr("settings:countedSeparatelyPerLoginAndPerIP"),
          },
          {
            key: "auth.lockout.window_sec",
            label: tr("common:blockDuration"),
            kind: "number",
            suffix: tr("settings:s"),
          },
          {
            key: "session.ttl",
            label: tr("settings:sessionLifetime"),
            kind: "number",
            suffix: tr("settings:s"),
            placeholder: "86400",
            hint: tr("settings:activeSessionRecordIPDeviceNotTheSame"),
          },
        ]}
      />

      <SettingsSection
        title={tr("settings:region")}
        fields={[
          {
            key: "display.timezone",
            label: tr("settings:timeZone"),
            kind: "text",
            placeholder: "Asia/Shanghai",
            hint: tr("settings:datesInTheAdminPanelUserAccountAnd"),
          },
        ]}
      />

      <SettingsSection
        title={tr("settings:gdprAndPrivacy")}
        description={tr("settings:enabledSeparatelyDependingOnJurisdictionOffByDefault")}
        fields={[
          {
            key: "gdpr.enabled",
            label: tr("settings:enableTheGDPRModule"),
            kind: "switch",
            hint: tr("settings:mainSwitchForGDPRComplianceFeaturesInThe"),
          },
          {
            key: "gdpr.export.enabled",
            label: tr("settings:dataExportArt1520"),
            kind: "switch",
            hint: tr("settings:allowUsersToDownloadAJSONArchiveOf"),
          },
          {
            key: "gdpr.erasure.enabled",
            label: tr("settings:deletionAnonymizationArt17"),
            kind: "switch",
            hint: tr("settings:anonymizesTheAccountSPersonalDataWhileKeeping"),
          },
          {
            key: "gdpr.export.security_cooldown_hours",
            label: tr("settings:exportCooldownAfterAnEmailPasswordChange"),
            kind: "number",
            suffix: tr("settings:h"),
            placeholder: "24",
            hint: tr("settings:protectionAgainstDataExportAfterAnAccountTakeover"),
          },
          {
            key: "gdpr.export.allow_cooldown_bypass_with_2fa",
            label: tr("settings:bypassTheCooldownWithA2FACode"),
            kind: "switch",
            hint: tr("settings:allowAnInstantExportDuringTheCooldownWhen"),
          },
          {
            key: "gdpr.export.rate_limit_hours",
            label: tr("settings:intervalBetweenExports"),
            kind: "number",
            suffix: tr("settings:h"),
            placeholder: "24",
            hint: tr("settings:minimumTimeBetweenRepeatedDataExportsOfOne"),
          },
        ]}
      />

      <SettingsSection
        title={tr("settings:store")}
        fields={[
          {
            key: "shop.catalog.guest_access",
            label: tr("settings:storeWithoutSignIn"),
            kind: "switch",
            hint: tr("settings:whenOffVisitorsOnlySeeTheSignIn"),
          },
        ]}
      />

      <SettingsSection
        title={tr("common:balanceTopUp")}
        description={tr("settings:amountsInTheBaseCurrencySeparatedByCommas")}
        fields={[
          {
            key: "ui.client.settings.topup_presets",
            label: tr("settings:quickTopUpAmounts"),
            kind: "text",
            placeholder: "10, 20, 50, 100, 200, 500",
          },
          {
            key: "ui.client.settings.topup_default",
            label: tr("settings:defaultAmount"),
            kind: "number",
            placeholder: "100",
          },
        ]}
      />

      <SettingsSection
        title={tr("common:orders")}
        description={tr("settings:whatToDoIfServiceDeliveryFails")}
        fields={[
          {
            key: "orders.delivery.max_attempts",
            label: tr("settings:deliveryAttempts"),
            kind: "number",
            hint: tr("settings:whenAttemptsRunOutTheOrderIsMarked"),
          },
          {
            key: "orders.delivery.retry_backoff_sec",
            label: tr("settings:pauseBetweenAttempts"),
            kind: "number",
            suffix: tr("settings:s"),
          },
        ]}
      />

      <SettingsSection
        title={tr("common:referralProgram")}
        fields={[
          {
            key: "referral.percent",
            label: tr("settings:referralCommission"),
            kind: "number",
            suffix: "%",
            hint: tr("settings:creditedToTheInviterSBonusBalanceFrom"),
          },
          {
            key: "referral.require_verified",
            label: tr("settings:verifiedUsersOnly"),
            kind: "switch",
            hint: tr("settings:noBonusUntilTheInvitedUserVerifiesTheir"),
          },
        ]}
      />

      <SettingsSection
        title={tr("common:lua")}
        description={tr("settings:runningIntegrationScriptsInTheWorker")}
        fields={[
          { key: "lua.call_timeout_sec", label: tr("settings:callTimeout"), kind: "number", suffix: tr("settings:s") },
          {
            key: "lua.max_retries",
            label: tr("settings:retriesOnTimeout"),
            kind: "number",
            hint: tr("settings:theScriptMustBeIdempotentOtherwiseARetry"),
          },
          { key: "lua.retry_backoff_sec", label: tr("settings:pauseBeforeRetry"), kind: "number", suffix: tr("settings:s") },
        ]}
      />

      <SettingsSection
        title={tr("common:triggers")}
        fields={[
          { key: "triggers.max_retries", label: tr("settings:actionAttempts"), kind: "number" },
          {
            key: "triggers.max_fires_per_event_per_minute",
            label: tr("settings:eventFiringsPerMinute"),
            kind: "number",
            hint: tr("settings:antiLoopProtectionAgainstATriggerWhoseAction"),
          },
        ]}
      />
    </div>
  )
}
