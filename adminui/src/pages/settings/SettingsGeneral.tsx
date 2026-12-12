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
  return (
    <div className="columns-1 gap-4 xl:columns-2 [&>*]:break-inside-avoid">
      <SettingsSection
        title="Безопасность"
        fields={[
          {
            key: "auth.registration_enabled",
            label: "Регистрация пользователей",
            kind: "switch",
            hint: "Разрешить новым пользователям самостоятельно регистрироваться в системе (включено по умолчанию).",
          },
          {
            key: "auth.registration.email_required",
            label: "Регистрация по email",
            kind: "switch",
            hint: "Email обязателен, логин подбирается по нему автоматически и в личном кабинете не показывается; вход — по email.",
          },
          {
            key: "auth.email_domains.allowed",
            label: "Разрешённые домены email",
            kind: "text",
            placeholder: "qq.com, 163.com, gmail.com",
            hint: "Через запятую, в порядке списка в форме регистрации. Пусто — любой домен (кроме запрещённых).",
          },
          {
            key: "auth.verify.send_on_register",
            label: "Код подтверждения сразу после регистрации",
            kind: "switch",
            hint: "Пользователь может пропустить подтверждение и сделать это позже в личном кабинете.",
          },
          {
            key: "plugins.guards.fail_closed",
            label: "Отказ при сбое проверки плагина",
            kind: "switch",
            hint: "Если антиабуз-плагин упал или не ответил за 5 секунд: включено — регистрация, вход и заказ отклоняются, выключено — пропускаются. Ошибка пишется в журнал в обоих случаях.",
          },
          {
            key: "auth.2fa.required_for_admin",
            label: "Обязательная 2FA для админов",
            kind: "switch",
            hint: "Роли с доступом в панель не смогут выполнять никаких действий, пока не включат второй фактор.",
          },
          {
            key: "auth.2fa.email_reset_enabled",
            label: "Сброс 2FA по коду из письма",
            kind: "switch",
            hint: "Разрешить пользователям с подтверждённой почтой сбрасывать 2FA одноразовым кодом (по умолчанию выключено).",
          },
          {
            key: "auth.security_mail.first_verified_only",
            label: "Письма безопасности только на первую почту",
            kind: "switch",
            hint: "Отправлять коды сброса пароля и 2FA только на первую подтверждённую почту аккаунта.",
          },
          {
            key: "auth.lockout.max_attempts",
            label: "Попыток входа до блокировки",
            kind: "number",
            hint: "Считается по логину и по IP отдельно.",
          },
          {
            key: "auth.lockout.window_sec",
            label: "Длительность блокировки",
            kind: "number",
            suffix: "сек",
          },
          {
            key: "session.ttl",
            label: "Время жизни сессии",
            kind: "number",
            suffix: "сек",
            placeholder: "86400",
            hint: "Запись об активной сессии (IP/устройство). Не путать со временем жизни токена.",
          },
        ]}
      />

      <SettingsSection
        title="Регион"
        fields={[
          {
            key: "display.timezone",
            label: "Часовой пояс",
            kind: "text",
            placeholder: "Asia/Shanghai",
            hint: "Даты в админке, личном кабинете и письмах показываются в этом поясе (IANA, например Asia/Shanghai).",
          },
        ]}
      />

      <SettingsSection
        title="GDPR и приватность"
        description="Включается отдельно в зависимости от юрисдикции (по умолчанию выключено)."
        fields={[
          {
            key: "gdpr.enabled",
            label: "Включить модуль GDPR",
            kind: "switch",
            hint: "Главный переключатель функций соответствия GDPR в личном кабинете.",
          },
          {
            key: "gdpr.export.enabled",
            label: "Выгрузка данных (Art. 15/20)",
            kind: "switch",
            hint: "Разрешить пользователям скачивать JSON-архив своих персональных данных.",
          },
          {
            key: "gdpr.erasure.enabled",
            label: "Удаление / анонимизация (Art. 17)",
            kind: "switch",
            hint: "Анонимизирует ПДн аккаунта с сохранением бухгалтерских записей по заказам и платежам.",
          },
          {
            key: "gdpr.export.security_cooldown_hours",
            label: "Кулдаун выгрузки после смены почты/пароля",
            kind: "number",
            suffix: "ч",
            placeholder: "24",
            hint: "Защита от выгрузки данных при захвате аккаунта (0 — отключить).",
          },
          {
            key: "gdpr.export.allow_cooldown_bypass_with_2fa",
            label: "Обход кулдауна по 2FA-коду",
            kind: "switch",
            hint: "Разрешить мгновенную выгрузку в период кулдауна при подтверждении кодом 2FA.",
          },
          {
            key: "gdpr.export.rate_limit_hours",
            label: "Интервал между выгрузками",
            kind: "number",
            suffix: "ч",
            placeholder: "24",
            hint: "Минимальное время между повторными выгрузками данных одного пользователя.",
          },
        ]}
      />

      <SettingsSection
        title="Магазин"
        fields={[
          {
            key: "shop.catalog.guest_access",
            label: "Каталог без входа",
            kind: "switch",
            hint: "Выключено — гости видят только страницу входа: каталог, способы оплаты и гостевой заказ закрыты на сервере.",
          },
        ]}
      />

      <SettingsSection
        title="Заказы"
        description="Срок оплаты счёта и что делать, если выдача услуги упала."
        fields={[
          {
            key: "orders.payment.timeout_min",
            label: "Срок оплаты счёта",
            kind: "number",
            suffix: "мин",
            hint: "Неоплаченный счёт отменяется по истечении срока; 0 — не отменять. Оплата, пришедшая позже, всё равно зачисляется.",
          },
          {
            key: "orders.delivery.max_attempts",
            label: "Попыток выдачи",
            kind: "number",
            hint: "После исчерпания заказ признаётся проваленным, а сумма возвращается на внутренний баланс.",
          },
          {
            key: "orders.delivery.retry_backoff_sec",
            label: "Пауза между попытками",
            kind: "number",
            suffix: "сек",
          },
        ]}
      />

      <SettingsSection
        title="Реферальная программа"
        fields={[
          {
            key: "referral.percent",
            label: "Отчисления рефереру",
            kind: "number",
            suffix: "%",
            hint: "Начисляется на бонусный баланс пригласившего с каждого платежа приглашённого.",
          },
          {
            key: "referral.require_verified",
            label: "Только за подтверждённых",
            kind: "switch",
            hint: "Не начислять бонус, пока приглашённый не подтвердил email: так сложнее приглашать самого себя.",
          },
        ]}
      />

      <SettingsSection
        title="Lua"
        description="Исполнение скриптов интеграций в воркере."
        fields={[
          { key: "lua.call_timeout_sec", label: "Таймаут вызова", kind: "number", suffix: "сек" },
          {
            key: "lua.max_retries",
            label: "Повторов при таймауте",
            kind: "number",
            hint: "Скрипт должен быть идемпотентным — иначе повтор может выдать услугу дважды.",
          },
          { key: "lua.retry_backoff_sec", label: "Пауза перед повтором", kind: "number", suffix: "сек" },
        ]}
      />

      <SettingsSection
        title="Триггеры"
        fields={[
          { key: "triggers.max_retries", label: "Попыток выполнения действия", kind: "number" },
          {
            key: "triggers.max_fires_per_event_per_minute",
            label: "Срабатываний события в минуту",
            kind: "number",
            hint: "Анти-петля: защита от триггера, который своим действием запускает сам себя.",
          },
        ]}
      />
    </div>
  )
}
