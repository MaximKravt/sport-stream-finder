# Flashscore App — Аналитика спорта и подбор трансляций

Стартовый проект веб-приложения в стиле Flashscore: агрегация матчей (Футбол + NHL + КХЛ),
турнирные таблицы (Standings), просмотр трансляций (iframe / HLS `.m3u8` / Acestream)
и фоновые Web Push уведомления.

## Стек

- **Backend:** Node.js (ESM), Express, Lowdb (JSON), web-push, node-cron, axios
- **Frontend:** Vue 3 (`<script setup>`), Vite, Tailwind CSS, Pinia, Lucide Icons, hls.js
- **PWA:** Service Worker (`client/public/sw.js`) для приёма push-уведомлений

## Структура

```
flashscore-app/
├── package.json              # параллельный запуск client + server (concurrently)
├── server/
│   ├── package.json
│   ├── db.json               # JSON-БД: пользовательские ссылки + push-подписки
│   ├── stream-aliases.json   # ручные привязки «матч → трансляция» (переопределяют поиск)
│   └── src/
│       ├── index.js          # Express сервер, CORS, роуты
│       ├── config/vapid.js   # VAPID-ключи (можно переопределить через env)
│       ├── services/
│       │   ├── nhlService.js        # реальное NHL API (api-web.nhle.com)
│       │   ├── footballService.js   # football-data.org v4 (матчи + табличные API-хелперы)
│       │   ├── khlService.js        # реальное КХЛ API (прокси puckway/khl-hockeytech → HockeyTech)
│       │   ├── standingsService.js  # турнирные таблицы: Футбол + NHL + КХЛ, кэш 20 минут
│       │   ├── streamResolver.js    # авто-поиск трансляций (провайдеры + кэш + алиасы)
│       │   │   └── streamSources/   # liveballSource.js · sportcastSource.js · nameMatching.js
│       │   └── matchAggregator.js   # единый формат: Футбол + NHL + КХЛ
│       ├── controllers/
│       │   ├── streamController.js # GET /api/streams, /api/streams/resolve
│       │   └── pushController.js   # подписки + отправка Web Push
│       ├── routes/
│       │   └── standings.js   # GET /api/standings/:sport?league=PL
│       └── cron/
│           └── livePoller.js  # фоновая проверка счёта (node-cron)
└── client/
    ├── package.json
    ├── index.html
    ├── vite.config.js
    ├── tailwind.config.js
    ├── postcss.config.js
    ├── public/sw.js
    └── src/
        ├── main.js
        ├── App.vue
        ├── style.css
        ├── stores/matchesStore.js
        ├── stores/standingsStore.js
        ├── utils/pushSubscriber.js
        └── components/
            ├── Header.vue
            ├── Sidebar.vue
            ├── MatchList.vue
            ├── MatchCard.vue
            ├── StandingsTable.vue
            ├── StreamModal.vue
            └── PushToggle.vue
```

## Установка и запуск

```bash
# 1. Установить зависимости (корень, сервер, клиент)
npm install
npm --prefix server install
npm --prefix client install

# 2. Запустить оба приложения одной командой
npm start
```

- Frontend: http://localhost:5173
- Backend API: http://localhost:3000

## Переменные окружения

Файл `server/.env` (в git не попадает) — готовый шаблон лежит в `server/.env.example`:

```bash
copy server\.env.example server\.env   # Windows
cp server/.env.example server/.env     # Linux/macOS
```

```bash
# основной источник футбольных данных: матчи + турнирные таблицы
FOOTBALL_DATA_KEY=...      # токен football-data.org — https://www.football-data.org/client/register
# резервный источник таблиц, необязателен
FOOTBALL_DATA_IO_KEY=...   # ключ footballdata.io — https://footballdata.io/signup

# авто-поиск трансляций (streamResolver.js) — ниже значения по умолчанию
STREAM_RESOLVER_PROVIDERS=sportcast,liveball
STREAM_MATCH_MIN_SCORE=0.7
STREAM_MATCH_WINDOW_MINUTES=45
#STREAM_RESOLVER_DISABLED=1
```

### Футбол: матчи и таблицы — football-data.org v4

`footballService.js` работает с `https://api.football-data.org/v4` и передаёт токен заголовком
`X-Auth-Token: FOOTBALL_DATA_KEY` (тариф **TIER_ONE**: топ-5 лиг + Лига чемпионов, лимит —
**10 запросов в минуту**).

```
GET /v4/matches?competitions=PL,PD,SA,BL1,FL1&dateFrom={YYYY-MM-DD}&dateTo={YYYY-MM-DD}
GET /v4/competitions/{PL|PD|SA|BL1|FL1|CL}/standings
```

Особенности бесплатного тарифа, которые учтены в коде:

- **фильтр `competitions` обязателен**: без него `/matches` на free-плане отдаёт только
  Campeonato Brasileiro Série A, а с одним кодом (`competitions=PL`) — пустой список; список из
  пяти кодов возвращает матчи всех топ-5 лиг;
- **окно дат — минимум два дня**: запрос с `dateFrom = dateTo` (один день) приходит пустым,
  поэтому окно всегда `сегодня → завтра` (`MATCHES_WINDOW_DAYS`). Заодно это компенсирует разницу
  часовых поясов: вечерний матч уже может лежать под следующей (UTC) датой;
- **длинные периоды недоступны**: больше 10 дней → HTTP 400 `Specified period must not exceed 10 days`;
- **кэш 30 секунд** (`MATCHES_CACHE_TTL_MS`): клиент опрашивает `/api/matches` каждые 30 секунд, а
  фоновый поллер — раз в 2 минуты, без кэша лимит в 10 запросов в минуту был бы превышен;
- пустой ответ (например, пауза на матчи сборных) тоже кэшируется и пишется в лог.

Маппинг под формат проекта: `id = fb_{match.id}`, `league = competition.name`,
`homeTeam/awayTeam = name || shortName`, `homeScore/awayScore = score.fullTime.* ?? 0`,
`startTime = utcDate`, а статусы v4 сводятся к трём состояниям интерфейса — `IN_PLAY` / `PAUSED` →
`LIVE` (в `period` попадает текущая минута), `FINISHED` / `AWARDED` → `FINISHED`, остальные →
`UPCOMING`.

footballdata.io остаётся **резервным источником турнирных таблиц** (`FOOTBALL_DATA_IO_KEY`,
`Bearer`): он подключается, только если football-data.org недоступен, ответил ошибкой или токен не
задан. При HTTP 429 фолбэк не выполняется — сообщение о лимите «10 запросов в минуту» точнее, чем
ошибка резервного провайдера.

VAPID-ключи можно переопределить переменными `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.

## Источник данных КХЛ

`khlService.js` работает без API-ключа и без платных сервисов. Данные берутся из
HockeyTech-фида через публичный прокси **`puckway/khl-hockeytech`** (Cloudflare Worker,
исходники — https://github.com/puckway/khl-hockeytech):

```
https://khl.shayy.workers.dev?url=<URL-фида>
```

Прокси валидирует параметр `url` и параметры фида, поэтому форма запроса строго определена:

- путь обязан быть `/feed/?...` — вариант `/feed/index.php?...` отклоняется с `500`
  (`ZodError: Invalid input`);
- `fmt=json`, `key` и `client_code` обязательны; для этого прокси `key = client_code = khl`;
- для `view=scorebar` обязательны `numberofdaysback` и `numberofdaysahead`.

Используются два view одного фида:

| View | Что даёт | Зачем |
| ---- | -------- | ----- |
| `SiteKit.Scorebar` | команды, статус, абсолютное время начала (`GameDateISO8601`) | основной список игр (окно `numberofdaysback=1 … numberofdaysahead=1`) |
| `SiteKit.Gamesbydate` | **реальный счёт** (`home_goal_count` / `visiting_goal_count`) и текущий период | в `Scorebar` поля `HomeGoals` / `VisitorGoals` — это сезонные голы из таблицы (читаются как `33:34`), а не счёт матча |

Записи объединяются по id игры (`Scorebar.ID` = `Gamesbydate.game_id`). Если `Scorebar`
недоступен, список строится только из `Gamesbydate` за три дня (−1 / сегодня / +1), а
недоступность отдельной даты не роняет остальные.

Нормализация в единый формат:

| Наш формат | Источник |
| ---------- | -------- |
| `id` | `khl_${game_id}` |
| `sport` | всегда `khl` |
| `league` | всегда `КХЛ` |
| `homeTeam` / `awayTeam` | `home_team_name` / `visiting_team_name` |
| `homeScore` / `awayScore` | `parseInt(home_goal_count)` / `parseInt(visiting_goal_count)` |
| `status` | `status` / `GameStatus`: `1` → `UPCOMING`, `2` → `LIVE`, `4` → `FINISHED` (фолбэк — текстовый `game_status`) |
| `period` | для live-матчей: `P1`–`P3`, `OT` (4), `БУ` (5 либо код `>5` при `shootout=1`) |
| `startTime` | `GameDateISO8601` (Scorebar), фолбэк — `date_played` + `schedule_time` по московскому времени (UTC+3) |

> ⚠️ Часть полей из исходного ТЗ (`game_id`, `home_goal_count`, `period_long`, `date_time`)
> в ответе отсутствует: `Scorebar` отдаёт PascalCase (`ID`, `HomeGoals`), а `Gamesbydate` —
> snake_case. В маппинге выше используются реальные поля фида.

Прокси публичный и не гарантирует SLA: при его недоступности сервис пишет предупреждение
в лог, КХЛ-матчи пропускаются, приложение продолжает работать с футболом и NHL.

## Турнирные таблицы (Standings)

`standingsService.js` собирает таблицы трёх турниров и кэширует их **в памяти на 20 минут**
(`CACHE_TTL_MS`), потому что клиент обновляет `/api/matches` каждые 30 секунд — без кэша
каждый переход во вкладку бил бы по трём внешним API. В ответе есть флаг `cached`.

| Спорт | Источник | Группы таблицы |
| ----- | -------- | -------------- |
| Футбол | `GET https://api.football-data.org/v4/competitions/{code}/standings` (`X-Auth-Token: FOOTBALL_DATA_KEY`), резерв — footballdata.io (`FOOTBALL_DATA_IO_KEY`) | Общая |
| NHL | `GET https://api-web.nhle.com/v1/standings/now` | Общая, 2 конференции, 4 дивизиона |
| КХЛ | `GET https://khl.api.webcaster.pro/api/khl_mobile/teams.json?locale=ru` | Общая, 2 конференции, 4 дивизиона |

### Коды лиг (футбол)

| Код | Лига | football-data.org (основной) | footballdata.io (резерв) |
| --- | ---- | ---------------------------- | ------------------------ |
| `PL` | Premier League (Англия) | ✅ | ✅ (id 15) |
| `PD` | La Liga (Испания) | ✅ | ✅ (id 10) |
| `SA` | Serie A (Италия) | ✅ | ❌ HTTP 403 `league_not_available_on_plan` |
| `BL1` | Bundesliga (Германия) | ✅ | ❌ |
| `FL1` | Ligue 1 (Франция) | ✅ | ❌ |

Бесплатный токен football-data.org (TIER_ONE) отдаёт все пять турниров, поэтому в интерфейсе
выведены АПЛ, Ла Лига, Серия A, Бундеслига и Лига 1 (`STANDINGS_LEAGUES` в
`client/src/stores/standingsStore.js`). Ошибки провайдера сервис пробрасывает клиенту вместе с
понятным текстом, а не отдаёт пустую таблицу; футболический HTTP-слой (заголовок `X-Auth-Token`,
маппинг ошибок, выбор блока `TOTAL`) общий с матчами — `fetchCompetitionStandings()` в
`footballService.js`.

### Колонки

Все три вида спорта отдают один и тот же набор полей, поэтому на фронтенде одна таблица:

| Колонка | Поле | Футбол | Хоккей |
| ------- | ---- | ------ | ------ |
| `#` | `position` | место | место |
| Команда | `team` (+ `logo`) | клуб | клуб |
| И | `played` | матчи | игры |
| В | `wins` | победы | победы **в основное время** |
| Н/ОТ | `draws` | ничьи | овертаймы и буллиты (`otw+sow+otl+sol`) |
| П | `losses` | поражения | поражения в основное время |
| ЗШ:ПШ | `goalsFor:goalsAgainst` | мячи | шайбы |
| О | `points` | 3 за победу | 2 за победу, 1 за поражение в ОТ/БУ |

Инвариант `И = В + Н/ОТ + П` (а для футбола ещё и `О = 3×В + Н`) выполняется для каждой строки.

### Цветовые зоны

Бэкенд помечает строку зоной (`zone.type` = `playoff` / `eurocup` / `relegation`), а
`StandingsTable.vue` рисует по ней полосу слева — зелёную для плей-офф и еврокубков, красную
для вылета, как на Flashscore; под таблицей собирается легенда.

- **Футбол** — правила заданы для каждой лиги в `FOOTBALL_LEAGUES` (Лига чемпионов, Лига Европы, вылет).
- **NHL** — топ-16 общей таблицы, топ-8 конференции, топ-3 дивизиона (правила уайлд-кард упрощены).
- **КХЛ** — топ-16 / топ-8 конференции (зелёные) и 17–22 / 9–11 (красные, «Вне плей-офф»),
  в дивизионе — лидер («Победитель дивизиона»).

> ⚠️ **Прокси puckway/khl-hockeytech таблицу КХЛ не отдаёт.** Из ТЗ предполагался запрос
> `https://khl.shayy.workers.dev?url=…/feed/?feed=statviewfeed&view=standings…`, однако воркер
> валидирует `feed` Zod-union только для `modulekit` и `gc` (`statviewfeed` → HTTP 500
> `invalid_union`), а объявленные в схеме `view=statviewtype` / `view=standingtypes` обработчика
> в роутере не имеют и попадают в catch-all (`HTTP 404`). Сам HockeyTech-фид блокирует наш IP
> («Client access denied»), поэтому таблица берётся из официального мобильного API КХЛ: он одним
> запросом отдаёт `gp / w / otw / sow / otl / sol / l / pts / gf / ga`, а также конференцию,
> дивизион и логотип каждой команды. Матчи КХЛ по-прежнему идут через прокси (`khlService.js`).

## API

| Метод  | Эндпоинт                     | Описание                              |
| ------ | ---------------------------- | ------------------------------------- |
| GET    | `/api/matches`               | Все матчи (Футбол + NHL + КХЛ)        |
| GET    | `/api/standings`             | Доступные турниры и коды лиг          |
| GET    | `/api/standings/:sport`      | Турнирная таблица (для футбола нужен `?league=PL`) |
| GET    | `/api/streams`               | Все трансляции из `db.json` (только чтение) |
| GET    | `/api/streams/:matchId`      | Трансляции конкретного матча          |
| GET    | `/api/streams/resolve`       | Авто-поиск трансляций (`matchId,sport,home,away,start`) |
| GET    | `/api/push/vapid-public-key` | Публичный VAPID-ключ                  |
| POST   | `/api/push/subscribe`        | Сохранить push-подписку               |
| POST   | `/api/push/send`             | Отправить уведомление `{title,body}`  |

## Web Push

VAPID-ключи лежат в `server/src/config/vapid.js` и по умолчанию уже валидны.
Для продакшена переопределите их переменными окружения:

```bash
VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:you@example.com
```

Сгенерировать новую пару: `npx web-push generate-vapid-keys`.

> Push-уведомления работают только в secure context (https или http://localhost).

## Трансляции

`StreamModal.vue` автоматически определяет тип ссылки:

- `*.m3u8` → проигрывание через **hls.js** в `<video>`
- `http(s)://...` → показ в `<iframe>`
- `acestream://...` → кнопка «Открыть в Ace Player»

> Ручное добавление и удаление трансляций из интерфейса убрано. Список трансляций
> хранится в `server/db.json` и редактируется только там; API (`/api/streams`)
> работает в режиме чтения.

## Автоматический поиск трансляций

`server/src/services/streamResolver.js` подбирает поток к матчу сам, так что
ссылки в `db.json` прописывать не обязательно:

| Провайдер | Источник | Что отдаёт | Покрытие |
| --------- | -------- | ---------- | -------- |
| `sportcast` | `GET https://sportcast.online/api/events` (JSON) | VK-embed (`vk.com/video_ext.php`, играет в `<iframe>`) + ссылка на страницу события | Футбол, NHL |
| `liveball` | `https://liveball.sx/hockey` и `/` (`a.lb-fixture` + `data-ts`) | страница матча, встраивается в `<iframe>` | КХЛ, NHL, Футбол |

Как сопоставляется матч:

1. **Время** — `data-ts` у LiveBall и `datetime` у Sportcast сравниваются со
   `startTime` из нашего API; окно ±45 минут (`STREAM_MATCH_WINDOW_MINUTES`).
2. **Названия** — латиница транслитерируется в кириллицу и сравнивается посимвольно
   (расстояние Левенштейна): «Manchester City FC» находит «Манчестер Сити»,
   «Edmonton Oilers» находит «Эдмонтон Ойлерз».
3. **Коды команд** — аббревиатура из логотипа Sportcast (`/logos/hockey/nhl/vgk.webp`)
   делает пару точной; коды передаёт клиент из наших матчей (`homeTeamCode`,
   `awayTeamCode` — NHL abbrev и футбольный `tla`).

Проверяются **обе** команды, порог — `STREAM_MATCH_MIN_SCORE` (по умолчанию 0.7).
Если матч не найден, плеер покажет «Трансляция для этого матча ещё не найдена», а
источник можно привязать вручную в `server/stream-aliases.json`:

```json
{
  "fb_560643": { "liveball": "/match/1557474" },
  "nhl-2026020359": { "sportcast": "vegas_dallas_nhl_reg_201126" },
  "khl_3001307": { "url": "https://example.com/embed/stream", "title": "Запасной поток" }
}
```

Провайдеры включаются через `STREAM_RESOLVER_PROVIDERS=sportcast,liveball`, поиск
целиком отключается переменной `STREAM_RESOLVER_DISABLED=1` (останутся только
записи из `db.json`).

Ограничения: это разбор чужих сайтов, поэтому при смене их вёрстки или API
провайдер может перестать находить матчи (плеер покажет «не найдено»). Sportcast
запрещает встраивание своих страниц (`X-Frame-Options: DENY`), а их собственный
плеер `embed.new.video` проверяет Referer и отвечает 403 — поэтому используется
VK-embed, а страница события открывается в новой вкладке.

## Автоматический режим просмотра (окно прямого эфира)

Плеер для конкретного события открывается и закрывается сам, без ручного выбора
трансляции:

- **За 15 минут до старта** матч переходит в режим «эфир через …»: клик по карточке
  матча (или по кнопке «Смотреть») открывает плеер, а доступная трансляция
  подставляется автоматически.
- **Во время матча** плеер показывает выбранный поток; можно вручную переключиться
  на другую трансляцию из списка.
- **По окончании матча** плеер скрывается: модальное окно закрывается само,
  HLS-поток останавливается, а для завершённых матчей просмотр больше не открывается.

Логика окна вынесена в `client/src/utils/matchTime.js`:

| Функция | Назначение |
| ------- | ---------- |
| `getWatchPhase(match, now)` | `upcoming` / `soon` (за 15 мин) / `live` / `finished` / `unavailable` |
| `isWatchable(match, now)` | можно ли показывать плеер сейчас |
| `getMinutesToStart(match, now)` | минут до старта (для обратного отсчёта) |
| `formatCountdown(minutes)` | «2 ч 05 мин» / «45 мин» |

Фазы матча:

| Фаза | Условие | UI |
| ---- | ------- | -- |
| `upcoming` | до старта больше 15 минут | кнопка «Скоро», подпись «эфир через …», в окне — обратный отсчёт |
| `soon` | от 15 минут до старта и до начала | плеер открывается автоматически после клика |
| `live` | `status === "LIVE"` | плеер играет, бейдж `LIVE` |
| `unavailable` | время старта неизвестно | плеер доступен сразу |
| `finished` | `status === "FINISHED"` или истёк максимальный срок после старта | плеер скрыт, клик по матчу ничего не открывает |

`useNow()` (`client/src/utils/useNow.js`) — единый «тик» времени на всё приложение
(каждые 15 секунд), поэтому карточки и модальное окно синхронно пересчитывают
окно эфира, не создавая собственных таймеров.

Чтобы окончание матча отображалось вовремя, `App.vue` хранит `id` выбранного
матча, а сам объект берёт из стора (`matchesStore.getMatchById`) — поэтому фоновое
обновление `/api/matches` раз в 30 секунд сразу меняет статус открытого плеера.

