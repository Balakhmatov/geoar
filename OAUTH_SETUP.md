# PullUp! — вход через Яндекс ID, VK ID, Telegram и Google

Гостевой вход и прежний парольный вход сохраняются. Кнопки появляются только для настроенных провайдеров.

1. Зарегистрировать веб-приложения в https://oauth.yandex.ru/ и https://id.vk.ru/about/business/go/. Для Telegram — бот и Login Widget в @BotFather (OIDC Client ID и Client Secret, не токен бота). Для Google — OAuth Client ID типа Web application в https://console.cloud.google.com/auth/clients.
2. Указать точные адреса возврата:
   - https://pullup.website/api/auth/oauth/yandex/callback
   - https://pullup.website/api/auth/oauth/vk/callback
   - https://pullup.website/api/auth/oauth/telegram/callback
   - https://pullup.website/api/auth/oauth/google/callback
   - Для Telegram также зарегистрировать origin https://pullup.website в Allowed URLs; оставить RS256 в настройках Login Widget.
   - Для www.pullup.website при использовании этого домена добавить также соответствующие адреса возврата.
3. Разрешить права Яндекс login:info, VK vkid.personal_info; Telegram и Google — openid profile. Телефон и email не запрашиваются.
4. На сервере добавить в .env, не в Git:

```dotenv
YANDEX_CLIENT_ID=
YANDEX_CLIENT_SECRET=
VK_CLIENT_ID=
TELEGRAM_CLIENT_ID=
TELEGRAM_CLIENT_SECRET=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
```

Яндекс поддерживает PKCE без секрета, но при наличии секрета он используется на сервере. VK использует OAuth 2.1 PKCE. Telegram и Google используют Authorization Code + PKCE, проверку подписи ID token через JWKS, issuer, audience и срок действия. Для Google дополнительно проверяется nonce. Google может потребовать настройку экрана согласия и подтверждение бренда.
5. Развернуть frontend и backend, перезапустить backend. MongoDB создаёт уникальный индекс oauthIdentity и TTL-коллекцию oauth_flows. GET /api/auth/providers показывает, задан ли ID провайдера.
6. Проверить на Safari и Android: создание гостя, вход через сервис, сохранение ID/фото/посещений, выход, повторный вход. Реальные OAuth-запросы требуют действующих ID и регистрации callback URL.

Первый вход преобразует гостя в постоянный аккаунт. При повторном входе в существующий аккаунт переносятся посещения и аватар, если у аккаунта его нет. Начатые маршруты отдельно не объединяются. Разные сервисы не объединяются по имени или email; привязка сервиса к существующему парольному аккаунту пока не реализована. OAuth-токены не сохраняются.

Документация: https://yandex.ru/dev/id/doc/ru/codes/code-url https://vkcom.github.io/vkid-web-sdk/docs/ , https://core.telegram.org/bots/telegram-login и https://developers.google.com/identity/openid-connect/openid-connect .

## Владелец и админка

В серверном `.env` задайте `GEOAR_ADMIN_EMAIL` — адрес Google-аккаунта владельца. Он не должен попадать в публичный репозиторий. При наличии этой настройки Google запрашивает также `email`; права выдаются только после проверки подписи Google ID token и `email_verified: true`, точного совпадения email. В базе сохраняется HMAC, не сам адрес. Обычная регистрация, имя, другие провайдеры не дают прав администратора. После входа через Google в собственном профиле появляется «Админка», а также кнопка выхода из аккаунта. Старый вход по ключу через `?admin=1` сохранён. При смене/удалении `GEOAR_ADMIN_EMAIL` ранее выданные права перестают действовать после перезапуска сервера. Для существующего Google-аккаунта потребуется повторно войти. Проверить на рабочем сервере: вход владельца, вход другого Google-аккаунта, запрет admin API для гостя, выход и повторный запрос admin API.
