# Flashscore App — Аналитика спорта и подбор трансляций

Стартовый проект веб-приложения в стиле Flashscore: агрегация матчей (Футбол + NHL + КХЛ),
турнирные таблицы (Standings: 10 футбольных турниров, NHL и КХЛ), просмотр трансляций (iframe / HLS `.m3u8` / Acestream)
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
│   ├── tv-channels.json      # ручные зеркала телеканалов «Матч ТВ» (необязателен)
│   ├── smoke-teams.mjs       # ручная проверка профиля команды (khl_36 nhl-TOR fb_57)
│   ├── smoke-flashscore.mjs  # ручная проверка провайдера Flashscore (нужен скрапер на 8000)
│   ├── smoke-uefa.mjs        # ручная проверка Лиги Европы и Лиги конференций (ESPN)
│   ├── smoke-streams.mjs     # ручная проверка сетки matchtv.ru, hqtv.su, матчинга и HLS-прокси
│   └── src/
│       ├── index.js          # Express сервер, CORS, роуты
│       ├── config/vapid.js   # VAPID-ключи (можно переопределить через env)
│       ├── services/
│       │   ├── nhlService.js        # реальное NHL API (api-web.nhle.com)
│       │   ├── footballService.js   # football-data.org v4 (матчи + табличные API-хелперы)
│       │   ├── espnStatsService.js  # ESPN: статистика, составы и события матча (без ключа)
│       │   ├── espnLeagueService.js # ESPN: лента, таблица и Match Center Лиги Европы и Лиги конференций
│       │   ├── flashscoreService.js # Flashscore (локальный скрапер, флаг FLASHSCORE_SCRAPER_URL)
│       │   ├── khlService.js        # реальное КХЛ API (прокси puckway/khl-hockeytech → HockeyTech)
│       │   ├── standingsService.js  # турнирные таблицы: Футбол + NHL + КХЛ, кэш 20 минут
│       │   ├── matchDetailsService.js # Match Center: детали одного матча (единый контракт)
│       │   ├── teamService.js       # профиль команды: результаты, календарь, состав
│       │   ├── streamResolver.js    # авто-поиск трансляций (провайдеры + кэш + алиасы)
│       │   │   └── streamSources/   # sporttvSource.js · setantaSource.js · liveballSource.js · matchtvSource.js · matchtvGuide.js · sportcastSource.js · nameMatching.js
│       │   ├── embedProxy.js        # прокси плеера и файлов LiveBall: в кадре только матч
│       │   ├── hlsProxy.js          # HLS-прокси: манифест и сегменты телеканалов с нашего origin
│       │   ├── leagueLogos.js       # логотипы турниров (футбол · NHL · КХЛ)
│       │   └── matchAggregator.js   # единый формат: Футбол + NHL + КХЛ
│       ├── controllers/
│       │   ├── streamController.js # GET /api/streams, /api/streams/resolve
│       │   ├── embedController.js  # GET /api/embed/liveball (+ /raw) и файлы страницы матча
│       │   ├── hlsController.js    # GET /api/hls?url=… — манифест текстом, сегмент потоком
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
    ├── smoke-search.mjs        # ручная проверка логики поиска (без зависимостей)
    ├── public/sw.js
    └── src/
        ├── main.js
        ├── App.vue
        ├── style.css
        ├── stores/matchesStore.js
        ├── stores/standingsStore.js
        ├── stores/matchDetailsStore.js
        ├── stores/teamStore.js
        ├── utils/pushSubscriber.js
        ├── utils/search.js         # глобальный поиск: нормализация и транслитерация названий
        └── components/
            ├── Header.vue
            ├── SearchBox.vue       # глобальный поиск в шапке: матчи, команды, турниры
            ├── Sidebar.vue
            ├── MatchList.vue
            ├── MatchCard.vue
            ├── MatchDetail.vue     # Match Center: ход матча, статистика, составы, очные встречи
            ├── SectionNote.vue     # пояснение к пустому разделу (нет данных / нет у провайдера)
            ├── LineupColumn.vue    # состав одной команды
            ├── TeamProfile.vue     # профиль команды: результаты, календарь, состав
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

> Backend — обычный Node-процесс **без hot-reload**: после правок в `server/` его нужно
> перезапустить (`npm start`), иначе клиент продолжит получать ответы старого API. Признак
> устаревшего процесса — в данных нет `homeTeamId` / `awayTeamId` и `teamKey`, а
> `/api/teams/:id` отвечает 404: названия команд тогда остаются некликабельными, потому что
> профиль команды открывать нечем. Проверка: `curl http://localhost:3000/api/teams/khl_36`.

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

# необязательный локальный скрапер Flashscore: становится основным для футбола
# (матчи, таблицы, Match Center, профиль клуба), football-data.org — резервом.
# Без этой строки приложение работает ровно как раньше.
#FLASHSCORE_SCRAPER_URL=http://localhost:8000

# статистика, составы и события футбольных матчей fb_, лента и таблицы Лиги
# Европы и Лиги конференций — публичный JSON ESPN, ключ не нужен (включено по
# умолчанию). ESPN_STATS=off возвращает прежнее «провайдер не отдаёт этот
# раздел» и убирает оба турнира из ленты.
#ESPN_STATS=off

# порт backend-сервера (по умолчанию 3000; удобно, когда 3000 занят)
#PORT=3100

# авто-поиск трансляций (streamResolver.js) — ниже значения по умолчанию
STREAM_RESOLVER_PROVIDERS=sporttv,setanta,sportcast,liveball,matchtv
STREAM_MATCH_MIN_SCORE=0.7
STREAM_MATCH_WINDOW_MINUTES=45
STREAM_MATCHTV_MAX=3            # сколько эфиров телеканалов показывать (только сверенные с программой)
STREAM_SETANTA_MAX=3            # сколько эфиров каналов Setanta (только сверенные с сеткой hqtv.su)
#STREAM_MATCHTV_DISCOVERY=0     # не искать зеркала каналов в каталоге iptv-org
#STREAM_SPORTCAST_VK=1          # вернуть VK-плеер Sportcast (по умолчанию выключен)
#STREAM_RESOLVER_DISABLED=1
```

### Футбол: матчи и таблицы — football-data.org v4

`footballService.js` работает с `https://api.football-data.org/v4` и передаёт токен заголовком
`X-Auth-Token: FOOTBALL_DATA_KEY` (тариф **TIER_ONE**: топ-5 лиг + DED / PPL / BSA / ELC / Лига чемпионов, лимит —
**10 запросов в минуту**).

```
GET /v4/matches?competitions=PL,PD,SA,BL1,FL1,DED,PPL,BSA,ELC,CL&dateFrom={YYYY-MM-DD}&dateTo={YYYY-MM-DD}
GET /v4/competitions/{PL|PD|SA|BL1|FL1|DED|PPL|BSA|ELC|CL}/standings
```

Особенности бесплатного тарифа, которые учтены в коде:

- **фильтр `competitions` обязателен**: без него `/matches` на free-плане отдаёт только
  Campeonato Brasileiro Série A, а с одним кодом (`competitions=PL`) — пустой список; список
  из десяти кодов (`FOOTBALL_MATCH_COMPETITIONS`) возвращает матчи всех доступных турниров;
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

С флагом `FLASHSCORE_SCRAPER_URL` маппинг другой, но контракт тот же: `id = fs_{match.id}`,
`homeTeamId` / `awayTeamId = fs_{team.id}`, `league` — название из `FLASHSCORE_LEAGUES`
(совпадает с football-data.org, чтобы фильтр ленты не менялся), `period` — фаза матча («1-й тайм»),
а статусы сайта (`scheduled` / `live` / `finished`) сводятся к тем же трём состояниям.

footballdata.io остаётся **резервным источником турнирных таблиц** (`FOOTBALL_DATA_IO_KEY`,
`Bearer`): он подключается, только если football-data.org недоступен, ответил ошибкой или токен не
задан. При HTTP 429 фолбэк не выполняется — сообщение о лимите «10 запросов в минуту» точнее, чем
ошибка резервного провайдера.

### Статистика, составы и ход матча — ESPN (без ключа, флаг `ESPN_STATS`)

Бесплатный тариф football-data.org отдаёт по матчу только счёт: составов и статистики в v4 нет.
В прайсе провайдера `Line-ups & Subs` входят в старшие платные пакеты, а удары, владение,
угловые, фолы, офсайды и сейвы продаются отдельным **Statistic Add-On (€15/мес)** поверх
платного тарифа. Поэтому Match Center для матчей `fb_<id>` добирает эти разделы из публичного
JSON ESPN (`espnStatsService.js`):

```
GET https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/scoreboard?dates=YYYYMMDD
GET https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event={id}
```

| Что | Сколько | Куда попадает |
| --- | ------- | ------------- |
| Статистика | 28 метрик у каждой команды | «Статистика»: владение, удары и удары в створ, угловые, офсайды, фолы, карточки, сейвы, передачи и точность, навесы, длинные передачи, отборы, перехваты, выносы, пенальти |
| Составы | стартовые 11 + запасные, формация | «Составы»: группы `Стартовый состав` / `Запасные`, номер и имя игрока, `4-2-3-1` в заголовке |
| События | голы (с ассистентом), карточки, замены, перерыв, итог | «Ход матча» |
| Стадион | `gameInfo.venue` | шапка, если v4 арену не прислал |

Сопоставление матча идёт по дате (±1 день), коду лиги (`PL → eng.1`, `CL → uefa.champions`, …)
и названиям команд через `nameScore` / `pairingScore` из `streamSources/nameMatching.js`: окно
±6 часов, порог 0.7 по паре и 0.6 по худшей из команд. Если в расписании лиги матч не нашёлся,
запрашивается общее расписание `soccer/all` — так находятся кубки вне десятки лиг ленты. Лига
Европы и Лига конференций в этом поиске не участвуют: они приходят в ленту напрямую (следующий
раздел), а их детали берутся по id события ESPN, без подбора по названиям.

Кэш: расписание дня — 10 минут, сводка живого матча — 30 секунд, завершённого — 5 минут. Кнопка
«Обновить» (`?force=1`) минует и кэш деталей матча, и кэш ESPN, поэтому счёт, статистика и события
обновляются сразу. Любая неудача ESPN (событие не найдено, 4xx/5xx, таймаут) не роняет детали
матча: разделы остаются пустыми и попадают в `degraded` («данных за этот матч нет»). Флаг
`ESPN_STATS=off` полностью выключает обогащение — тогда `stats` и `lineups` снова в `unsupported`.

Ограничения: ESPN — недокументированный внутренний API сайта, схема может измениться; xG в нём
нет (xG отдаёт Flashscore-скрапер), судьи и посещаемость приходят не всегда.

### Лига Европы и Лига конференций — ESPN (без ключа)

Лигу Европы и Лигу конференций football-data.org не отдаёт вовсе: `/v4/competitions` для
бесплатного TIER_ONE-токена содержит 13 турниров (топ-5 лиг, DED, PPL, BSA, ELC, CL, Евро, ЧМ),
и этих двух среди них нет — запрос к ним отклоняется (`/v4/competitions/EL` → HTTP 403
`not part of your plan`, `/v4/competitions/ECL` → HTTP 404). Оба турнира публикует ESPN — тот
же источник, что уже даёт статистику и составы матчам `fb_` (`espnLeagueService.js`):

```
GET https://site.api.espn.com/apis/site/v2/sports/soccer/{uefa.europa|uefa.europa.conf}/scoreboard?dates=YYYYMMDD
GET https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event={id}
GET https://site.api.espn.com/apis/v2/sports/soccer/{uefa.europa|uefa.europa.conf}/standings
```

| Что | Источник в ответе ESPN | Куда попадает |
| --- | ---------------------- | ------------- |
| Лента | `scoreboard` за сегодня и завтра (`18` матчей в игровой день) | `/api/matches`, id `uel_<event>` / `uecl_<event>`: команды с логотипами, логотип турнира, статус, минута живого матча |
| Таблица | `children[0].standings.entries` — 36 клубов общего этапа | `/api/standings/football?league=EL` / `ECL`, с зонами и легендой |
| Статистика | `boxscore.teams[].statistics` | «Статистика» — те же 28 метрик, что у матчей `fb_` |
| Составы | `rosters[].roster` + `formation` | «Составы» — стартовые 11, запасные, формация |
| Ход матча | `keyEvents` | «Ход матча» — голы с ассистентами, пенальти, автоголы, карточки, замены, перерыв, итог |
| Форма | `lastFiveGames` | «Форма» — последние пять матчей обеих команд |
| Арена | `gameInfo.venue` + сезон и стадия из `header.season` | шапка и «Информация» |

Зоны общего этапа ESPN подписывает сам (`note.description`): «Qualifies for round of 16»,
«Knockout phase playoffs - seeded» / `- unseeded`, «Eliminated» → «1/8 финала», «Стыковые матчи,
сеяные» / «Стыковые матчи, несеяные», «Вылет». Это те же границы, что объявлены в
`FOOTBALL_LEAGUES` для `EL` и `ECL` (1–8, 9–24, 25–36); они используются, если подпись не пришла.

Ограничения: очных встреч в сводке ESPN нет, поэтому у матчей `uel_`/`uecl_` раздел приходит в
`unsupported = ["h2h"]` («провайдер не отдаёт этот раздел»), а остальные разделы заполнены.
Тренеров ESPN не отдаёт, судьи приходят не всегда. Профиль клуба (`/api/teams/:id`) умеет только
football-data.org и Flashscore, а id команд у ESPN свои, поэтому названия команд этих матчей и
строки таблицы некликабельны. `ESPN_STATS=off` выключает вместе с обогащением и ленту, и таблицы:
`/api/standings/football?league=EL|ECL` отвечает понятной ошибкой с упоминанием флага.

Проверка вручную: `cd server` и `node smoke-uefa.mjs [YYYY-MM-DD] [uel_<id> uecl_<id> …]` — скрипт
печатает ленту обоих турниров, обе таблицы с зонами и разделы Match Center. Без аргументов
проверяются два завершённых матча `uel_401915534` (Milan — Ferencvaros) и
`uecl_401915831` (AGF — Braga).

VAPID-ключи можно переопределить переменными `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.

Флаг `FLASHSCORE_SCRAPER_URL` включает **необязательный** футбольный провайдер Flashscore
(локальный сервис-скрапер): пока строка не задана, к сервису не уходит ни один запрос и
футбол берётся только из football-data.org. Описание, команды запуска и известные
ограничения — в разделе «Flashscore Scraper (omkarcloud, self-hosted, MIT)» ниже.

## Рассмотренные альтернативы источников данных

### Apify: `statanow/flashscore-scraper-live` (разобран, не подключён)

Актёр Apify изучался как возможный источник футбольных матчей — вместо football-data.org или
в дополнение к нему. В проект **не подключён**, причины ниже.

Что даёт: скрапер Flashscore со live-счётом, расписанием, результатами, коэффициентами и
событиями матчей по 16 видам спорта. В режиме `with-history` каждая запись матча обогащается
формой обеих команд (до 100 последних игр), статистикой, инцидентами и очными встречами.

Схема входа актёра (полный набор полей со страницы `/input-schema`):

| Поле | Тип | По умолчанию | Значения |
| ---- | --- | ------------ | -------- |
| `sport` | string, обязательное | `football` | `all`, `football`, `hockey`, `basketball`, `tennis`, … (16 видов) |
| `dayOffsets` | string[] | `["0"]` | `0` — сегодня, `-1` — вчера, `1` — завтра; можно несколько дней |
| `mode` | string, обязательное | `with-history` | `standard` — только live; `with-history` — плюс снапшоты по `matchId` |
| `historyFromYear` | integer 1949…2100 | `1949` | глубина истории |
| `workers` / `sportConcurrency` / `historyLookupConcurrency` / `historyStorageRequestsPerSecond` | integer | 64 / 16 / 64 / 150 | параллелизм, память и темп запросов (тюнинг) |

Фильтра по конкретной лиге или матчу в схеме нет: забирается всё по виду спорта и дням.
Вызов идёт через Apify API и требует `APIFY_TOKEN`:

```
POST https://api.apify.com/v2/acts/statanow~flashscore-scraper-live/run-sync-get-dataset-items?token=<TOKEN>
POST https://api.apify.com/v2/acts/statanow~flashscore-scraper-live/runs?token=<TOKEN>
GET  https://api.apify.com/v2/datasets/<datasetId>/items?token=<TOKEN>
```

Почему не подключён:

- **турнирных таблиц у актёра нет** — Standings остаются на football-data.org, подмена невозможна;
- **экономика**: $0.001 за результат ($1 за 1000 матчей) плюс отдельная плата за старт актёра —
  $0.50 на бесплатном плане Apify ($5 кредитов в месяц, то есть порядка десяти запусков) и
  $0.05 на платных тарифах; прогон по всему футболу — это 500–1500 результатов за раз;
- **асинхронность**: актёр выполняется как задача на стороне Apify и отвечает через десятки
  секунд, тогда как клиент опрашивает `/api/matches` каждые 30 секунд, а фоновый поллер — раз
  в 2 минуты; держать ленту на таком источнике нельзя;
- **лишняя зависимость**: сейчас проект обходится бесплатными источниками и одним ключом
  football-data.org, а здесь нужен платный сторонний сервис.

Если источник всё же понадобится, разумный вариант — не замена ленты, а **обогащение деталей
матча по требованию** (статистика, инциденты, H2H) с агрессивным кэшем и опциональным
`APIFY_TOKEN` в `server/.env`: без токена приложение работает ровно как сейчас.

Похожие актёры (в работе не проверялись): `extractify-labs/flashscore-extractor` (футбол и
баскетбол, фильтр по датам −7…+7, без прокси) и `abotapi/sofascore-scraper` (от $1 за 1000,
20+ видов спорта).

Как и `streamResolver.js`, это разбор чужого сайта: источник может отвалиться при смене вёрстки,
а использование может расходиться с условиями Flashscore.

### Flashscore Scraper (omkarcloud, self-hosted, MIT) — подключён опционально

Открытый скрапер Flashscore
([`omkarcloud/flashscore-scraper`](https://github.com/omkarcloud/flashscore-scraper), MIT, Python 3.12)
подключён как **необязательный провайдер футбола** (`flashscoreService.js`): включается одним флагом
`FLASHSCORE_SCRAPER_URL`, а без него приложение работает как раньше — только на football-data.org.
Это **локальный сервис без ключей, без прокси и без оплаты**, который отдаёт то, чего у
football-data.org нет: детали матча (таймлайн, статистика, очные встречи, форма), профиль клуба и
таблицу всех десяти наших лиг с зонами.

Проверено на живых данных (сервис поднят локально на порту 8000, запросы — к его HTTP-API):

| Эндпоинт | Что вернул |
| -------- | ---------- |
| `/matches?sport=football&day=0` | **1064 матча в 329 турнирах** за ~0,2–0,8 с |
| `/matches?sport=football&day=-1`, `date=YYYY-MM-DD` | 1418 матчей за вчера; работают и смещение дня (-7…+7), и дата |
| `/matches/live-updates?sport=football` | только изменившиеся строки (~22 матча), ~0,17 с — дешёвый поллинг |
| `/matches/details?match=<id>` | статус, `stage` («1st Half»), `updated_at`, счёт, `available_tabs` |
| `/matches/statistics` · `/summary` · `/h2h` · `/lineups` · `/odds` | отдаются за 89–145 мс; Match Center берёт первые четыре (составы в текущей сборке приходят пустыми) |
| `/tournaments/standings?tournament=/football/england/premier-league/` | 20 команд, сезон `2026/2027`, у каждой строки `zone` и `zone_colour` |
| `/teams/details?team=<id>` | герб, страна, стадион, список турниров команды |

Таблицы есть у **всех десяти** наших лиг: `PL` 20 команд (сезон 2026/2027), `BL1` 18, `SA` 20,
`PD` 20, `FL1` 18, `DED` 18, `PPL` 18, `ELC` 24, `BSA` 20 (сезон 2026), `CL` 36 (общий этап).
Зоны приходят готовыми кодами `q1…q5` (квалификация и еврокубки) и `r1…r3` (понижение) с цветом
в `zone_colour`, но проект **намеренно оставил свои** правила зон и подписи легенды
(`FOOTBALL_LEAGUES`): иначе подписи и цвета менялись бы вместе с провайдером.

Запуск — Docker или venv:

```bash
git clone https://github.com/omkarcloud/flashscore-scraper && cd flashscore-scraper
python -m pip install -r requirements.txt
python run.py          # http://localhost:8000, /health отдаёт список всех 50 эндпоинтов
docker compose up -d   # альтернатива: готовый образ python:3.12-slim, тот же порт 8000
```

Адрес сервиса прописывается в `server/.env` строкой
`FLASHSCORE_SCRAPER_URL=http://localhost:8000` (без завершающего слэша). Если строка не задана,
приложение работает как раньше — сервис поднимать не обязательно.

Как подключено:

| Что | С флагом `FLASHSCORE_SCRAPER_URL` | Без флага |
| --- | --------------------------------- | --------- |
| Лента `/api/matches` | `getFlashscoreMatches()` — десять лиг, id матчей и команд `fs_<id>` | football-data.org, id `fb_<id>` |
| Таблицы `/api/standings/football?league=PL` | `fetchFlashscoreStandings()` — все десять лиг, `teamKey` = `fs_<id>` | football-data.org (резерв — footballdata.io) |
| Профиль команды `/api/teams/fs_<id>` | `/teams/details` + `/results` + `/fixtures` + `/squad` | football-data.org (`fb_<id>`) |
| Match Center `/api/matches/fs_<id>/details` | таймлайн, статистика, очные встречи, форма | football-data.org + ESPN (статистика, составы, события) |

Префиксы не пересекаются: `fs_` (матчи и команды Flashscore), `fb_`, `uel_` / `uecl_` (матчи
Лиги Европы и Лиги конференций из ESPN), `nhl-`, `khl_`, поэтому кликабельные команды, Match
Center и таблицы работают с любым провайдером без правок клиента. Флаг `FLASHSCORE_SCRAPER_URL`
на эти два турнира не влияет: у скрапера их нет ни в ленте, ни в таблицах, ни в деталях.

Резерв и деградация:

- Flashscore вызывается первым, но при **любой** неудаче (сервис не запущен, ответил 502/404,
  вернул пустую таблицу или 0 матчей) провайдер пишет предупреждение в лог (`[Flashscore] …`,
  `[Football] Flashscore не отдал матчей …`) и отдаёт пустой результат, после чего агрегатор
  берёт футбол из football-data.org — лента не пропадает и не падает;
- таблицы, зоны и легенда **остаются своими** (`FOOTBALL_LEAGUES`): коды `q1…r3` и цвета скрапера
  не используются, поэтому подписи легенды и цветные полосы одинаковы у обоих провайдеров;
- кэш: лента — 30 секунд, таблицы — 20 минут, профиль футбольной команды — 15 минут.

Проверка вручную (сервис запущен, флаг задан): `cd server` и `node smoke-flashscore.mjs` —
скрипт печатает ленту по лигам, все десять таблиц, профиль клуба и разделы Match Center; свои id
можно передать аргументами (`node smoke-flashscore.mjs fs_hA1Zm19f fs_0KQ0t3kf`).

Известные ограничения провайдера (проверено на живых данных, 22.11.2026):

- **составы приходят пустыми**: `/matches/lineups` отвечает 200, но `groups` пуст у всех
  проверенных завершённых матчей (14 из 14) — Match Center покажет «данных нет» (`degraded`),
  остальные разделы заполняются. У матчей `fb_` составы при этом приходят из ESPN; на `fs_`
  обогащение ESPN не распространяется;
- **арена, судьи и сезон в шапке пусты**: сайт не отдаёт их в `/matches/details` (`venue` есть
  только у `/teams/details`, и он используется в профиле клуба);
- **live-минута в ленте не приходит** — только фаза матча («1-й тайм»); минуты есть в таймлайне
  Match Center;
- **тур подписан по-английски** («Round 36», «Round of 16») и переводится в «Тур 36» / «1/8 финала»;
- **зрелость и ToS**: 6 коммитов, 5 звёзд, один автор, разбор HTML чужого сайта (в коде есть
  самолечение заголовка `x-fsign`, но вёрстка может измениться в любой момент); лицензия MIT
  покрывает код, а не данные Flashscore — та же оговорка, что и у актёра Apify.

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
| Футбол — Лига Европы и Лига конференций (`EL`, `ECL`) | `GET https://site.api.espn.com/apis/v2/sports/soccer/{uefa.europa\|uefa.europa.conf}/standings` (ESPN, без ключа; флаг `ESPN_STATS`) — резерва нет | Общий этап (36 клубов) с зонами |
| Футбол (флаг `FLASHSCORE_SCRAPER_URL`) | `GET {FLASHSCORE_SCRAPER_URL}/tournaments/standings?tournament=/football/england/premier-league/` — все десять лиг, `teamKey` = `fs_<id>`; при сбое сервиса таблица берётся из football-data.org | Общая |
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
| `DED` | Eredivisie (Нидерланды) | ✅ | ❌ (нет таблицы у резерва) |
| `PPL` | Primeira Liga (Португалия) | ✅ | ❌ |
| `BSA` | Campeonato Brasileiro Série A (Бразилия) | ✅ | ❌ |
| `ELC` | Championship (Англия, 2-й дивизион) | ✅ | ❌ |
| `CL` | UEFA Champions League (общий этап, 36 клубов) | ✅ | ❌ |
| `EL` | UEFA Europa League (общий этап, 36 клубов) | ❌ (нет в тарифе) | ❌ — источник ESPN (без ключа) |
| `ECL` | UEFA Conference League (общий этап, 36 клубов) | ❌ (нет в тарифе) | ❌ — источник ESPN (без ключа) |

Бесплатный токен football-data.org (TIER_ONE) открывает **десять** турниров: топ-5 лиг
(PL, PD, SA, BL1, FL1), а также DED, PPL, BSA, ELC и общий этап Лиги чемпионов (`CL`) —
все они выведены в интерфейсе (`STANDINGS_LEAGUES` в `client/src/stores/standingsStore.js`)
и попадают в ленту `/api/matches`. Кубковые Евро (`EC`) и ЧМ (`WC`) в тариф входят, но
таблицы у них сейчас нет (football-data.org отвечает 404 — турниры не идут), а Кубок
Либертадорес (`CLI`) относится к TIER_FOUR, то есть на бесплатном плане недоступен.
Лига Европы (`EL`) и Лига конференций (`ECL`) в тариф не входят вовсе, поэтому обе таблицы
и вся лента этих турниров приходят из ESPN (см. раздел «Лига Европы и Лига конференций — ESPN»)
— в списке лиг интерфейса их стало **двенадцать**.
С флагом `FLASHSCORE_SCRAPER_URL` **те же десять** таблиц приходят из Flashscore
(`fetchFlashscoreStandings()`), включая PPL, у которого у резервного провайдера таблицы нет;
подписи зон и легенда при этом по-прежнему берутся из `FOOTBALL_LEAGUES`, а не из кодов скрапера.
Ошибки провайдера сервис пробрасывает клиенту вместе с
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

- **Футбол** — правила заданы для каждой лиги в `FOOTBALL_LEAGUES`: еврокубки и Кубок
  Либертадорес (зелёные), плей-офф за выход в АПЛ и стыковые матчи Лиги чемпионов
  (`playoff`), вылет и «вне плей-офф» (красные).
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

## Match Center (детали матча)

Клик по карточке матча (или кнопка **«Детали»**) открывает детальный вид
`MatchDetail.vue` — он доступен и для завершённых матчей, а окно прямого эфира
по-прежнему открывается кнопкой «Смотреть».

Что показывает:

- **шапка** — счёт, статус, период, время начала, арена, город, сезон, стадия,
  судьи, линейные, тренеры (что есть у провайдера);
- **ход матча** — события по периодам/таймам: голы, удаления, замены, конец
  периода;
- **статистика** — броски, владение, большинство, пробег и т.п. с полосой
  сравнения команд;
- **составы** — звенья/пятёрки и позиции (кто в старте);
- **очные встречи** — итог серии (`матчей`, `победы`, `ничьи`, `голы`) и список
  встреч с пометками ОТ/SO;
- **форма** — последние матчи обеих команд: результат, соперник, счёт, где
  играли. Текущая игра в форму не попадает.

Источники и разделы:

| Провайдер | Ход матча | Статистика | Составы | Очные встречи | Форма |
| --------- | --------- | ---------- | ------- | ------------- | ----- |
| КХЛ       | ✅        | ✅         | ✅      | ✅            | ✅    |
| NHL       | ✅        | ✅         | ✅      | ✅ (серия + прошлый сезон) | ✅ |
| Футбол, `fb_<id>` (football-data.org + ESPN) | ✅ | ✅ (28 метрик) | ✅ (стартовые и запасные) | ✅ | ✅ |
| Футбол, `fb_<id>` с `ESPN_STATS=off` | ✅ | ❌ | ❌ | ✅ | ✅ |
| Футбол, `uel_<id>` / `uecl_<id>` (ESPN: Лига Европы, Лига конференций) | ✅ | ✅ (те же 28 метрик) | ✅ (стартовые и запасные) | ❌ в сводке ESPN нет (`unsupported`) | ✅ |
| Футбол (флаг `FLASHSCORE_SCRAPER_URL`, id `fs_<id>`) | ✅ | ✅ (xG, владение, удары, угловые…) | ⚠️ сайт отдаёт редко | ✅ | ✅ |

Раздел, которого у провайдера нет в принципе, приходит в `unsupported`
(клиент пишет «провайдер не отдаёт этот раздел»), а раздел, который провайдер
обычно отдаёт, но для этого матча он пуст, — в `degraded` («данных за этот
матч нет»). У матчей `fb_` обогащение ESPN включено по умолчанию, поэтому
`unsupported` пуст: если событие не нашлось или раздел пуст, он попадает в
`degraded`; с `ESPN_STATS=off` возвращается `unsupported = ["stats","lineups"]`.
У матчей `uel_`/`uecl_` источник один — ESPN, поэтому `unsupported = ["h2h"]`
(очных встреч в сводке нет), а пустые разделы предстоящего матча (статистика,
составы, ход матча) попадают в `degraded`.
У Flashscore статистика и таймлайн приходят для завершённых матчей, а `lineups` в текущей сборке
скрапера почти всегда пуст — он честно попадает в `degraded`, а не выдаётся за ошибку. Разделы
запрашиваются только те, что есть в `available_tabs` матча (у сайта это ещё и нестабильное имя:
таймлайн лежит то в `summary`, то в `report`), поэтому лишних запросов к сервису нет.

Кэш: завершённый матч хранится **5 минут**, живой/предстоящий — **30 секунд**;
кнопка «Обновить» запрашивает `?force=1` и обновляет данные сразу, но делает это
**тихо** — без спиннера и блокировки кнопки. Клиент держит свою копию ответа в
`matchDetailsStore.js`, поэтому повторное открытие того же матча не ждёт сеть, а
если сервер вернул те же данные, стор не трогается и страница не перерисовывается.

## Профиль команды (Team Profile)

Клик по названию команды — в карточке матча, в шапке Match Center, в составах и в
турнирной таблице — открывает модальное окно `TeamProfile.vue` с тремя разделами:
**Результаты**, **Календарь**, **Состав**. Данные отдаёт `GET /api/teams/:id`;
агрегатор `server/src/services/teamService.js` выбирает провайдера по префиксу id:

| Префикс | Провайдер | id | Источники |
| ------- | --------- | -- | --------- |
| `khl_<id>` | КХЛ (webcaster) | числовой id клуба | `team_v2.json` + `events_v2.json` (прошлые и будущие матчи) |
| `nhl-<ABBR>` | NHL (api-web.nhle.com) | 3-буквенный код клуба | `/roster/{abbr}/current` + `/club-schedule-season/{abbr}/now` |
| `fb_<id>` | football-data.org v4 | числовой id клуба | `/teams/{id}` + `/teams/{id}/matches?status=FINISHED\|SCHEDULED` |
| `fs_<id>` | Flashscore (флаг `FLASHSCORE_SCRAPER_URL`) | id клуба Flashscore | `/teams/details` + `/teams/results` + `/teams/fixtures` + `/teams/squad` |

Те же id приходят и в остальных ответах: `homeTeamId` / `awayTeamId` у матчей
(`/api/matches`) и в деталях матча, `lineups.<сторона>.teamId` в составах,
`teamKey` в строках турнирной таблицы — поэтому любая команда в интерфейсе
кликабельна.

Контракт ответа:

```
{ id, sport, provider, league,
  team:      { name, logo, location, division, conference, founded, venue, coach, record },
  results:   [{ matchId, date, competition, opponent, venue, score, ownScore, opponentScore, result, note }],
  calendar:  [{ matchId, date, competition, opponent, venue, startTime, note }],
  squad:     { groups: [{ title, players: [{ number, name, position, age, country, image, goals, assists }] }] },
  unsupported: [], degraded: [], fetchedAt }
```

Что важно:

- `results` / `calendar` — по **5** последних сыгранных и ближайших матчей; клик по
  строке с `matchId` открывает матч в Match Center, даже если его нет в текущей
  выдаче (в этом случае `App.vue` подставляет снимок из деталей матча).
- Кэш профиля — **5 минут**, для футбола **15 минут** (у football-data.org лимит
  10 запросов в минуту; у Flashscore лимита нет, но кэш общий для футбола); кнопка
  «Обновить» в шапке окна запрашивает `?force=1`.
- `unsupported` — раздел, которого у провайдера нет в принципе (например, состав не
  пришёл вместе с данными клуба), `degraded` — раздел обычно есть, но для этой
  команды пуст. Оба случая клиент объясняет текстом (`SectionNote.vue`) вместо
  пустого экрана.
- `record` (итог сезона) показывает только то, что реально отдал провайдер: у
  футбола v4 не даёт W/D/L клуба вне турнирной таблицы, поэтому чипсы скрыты.
- Повторное открытие команды не ждёт сеть: `client/src/stores/teamStore.js` держит
  копию по id, а обновление идёт **тихо** — если сервер вернул те же данные, стор не
  трогается и открытое окно не мигает.
- Проверка вручную: `cd server` и `node smoke-teams.mjs khl_36 nhl-TOR fb_57`.

## API

| Метод  | Эндпоинт                     | Описание                              |
| ------ | ---------------------------- | ------------------------------------- |
| GET    | `/api/matches`               | Все матчи (Футбол + NHL + КХЛ)        |
| GET    | `/api/matches/:id/details`   | Детали матча для Match Center (`?force=1` — минуя кэш) |
| GET    | `/api/teams/:id`             | Профиль команды: результаты, календарь, состав (`?force=1` — минуя кэш) |
| GET    | `/api/standings`             | Доступные турниры и коды лиг          |
| GET    | `/api/standings/:sport`      | Турнирная таблица (для футбола нужен `?league=PL`) |
| GET    | `/api/streams`               | Все трансляции из `db.json` (только чтение) |
| GET    | `/api/streams/:matchId`      | Трансляции конкретного матча          |
| GET    | `/api/streams/resolve`       | Авто-поиск трансляций (`matchId,sport,home,away,start`) |
| GET    | `/api/embed/liveball`        | Прокси страницы матча LiveBall: только плеер (`?url=/hockey/match/430715`) |
| GET/POST | `/api/embed/liveball/raw`  | Служебные запросы страницы LiveBall (проксируются как есть) |
| GET    | `/public/*`, `/albert`       | Файлы страницы матча LiveBall: скрипты плеера, стили, шрифты, иконки |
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

- `*.m3u8` → проигрывание через **hls.js** в `<video>`; манифест и сегменты идут
  через наш `/api/hls` (см. «HLS-прокси» ниже), поэтому поток играет даже когда
  зеркало не отдаёт CORS, проверяет `Referer` или живёт по `http://`.
  Автозапуск без звука — с кнопкой «Включить звук», ошибка потока — с кнопкой
  «Повторить»; при сбое прокси плеер один раз пробует прямую ссылку зеркала.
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
| `sporttv` | `https://sport-tv.by/hokkey/` и `/futbol/` (телегид дня) + страница передачи | прямой HLS канала с CDN (`live1.sport-tv.by/live/<канал>/playlist.m3u8?wmsAuthSign=…`) через наш `/api/hls`; плеер появляется на странице только когда эфир уже идёт | КХЛ, NHL, Футбол |
| `setanta` | `http://hqtv.su/<канал>` (сетка) + `/iframe/<канал>` (ссылки на поток) | прямой эфир канала Setanta как HLS (`.m3u8`, 1080p ≈3,8 Мбит/с) через наш `/api/hls`; канал попадает в список только если по сетке он вещает этот матч **в прямом эфире** | Футбол |
| `sportcast` | `GET https://sportcast.online/api/events` (JSON) | ссылка на страницу события (встраивать её нельзя: `X-Frame-Options: DENY`); VK-плеер включается флагом `STREAM_SPORTCAST_VK=1` | Футбол, NHL |
| `liveball` | `https://liveball.sx/hockey` и `/` (`a.lb-fixture` + `data-ts`) | страница матча через прокси плеера (см. ниже) | КХЛ, NHL, Футбол |
| `matchtv` | `GET https://matchtv.ru/tvguide?date=YYYY-MM-DD` (сетка всех каналов холдинга) + зеркала из `CATALOGUE`, `server/tv-channels.json` и каталога `iptv-org` | прямой эфир телеканала как HLS (`.m3u8`) через наш `/api/hls`; канал попадает в список только если по программе он показывает этот матч | КХЛ, NHL, Футбол |

Соцсети источниками трансляций не являются: эфиры YouTube и VK — это чужие
рестримы, которые либо открываются «по ссылке в чате», либо живут до первой
жалобы. Телеканалы «Матч ТВ» показывают те же матчи как обычный прямой эфир.

Как сопоставляется матч:

1. **Время** — `data-ts` у LiveBall, `datetime` у Sportcast и время из
   телегида Sport-TV сравниваются со `startTime` из нашего API; окно ±45 минут
   (`STREAM_MATCH_WINDOW_MINUTES`).
2. **Названия** — латиница транслитерируется в кириллицу и сравнивается посимвольно
   (расстояние Левенштейна): «Manchester City FC» находит «Манчестер Сити»,
   «Edmonton Oilers» находит «Эдмонтон Ойлерз». Отдельно распознаются сокращения
   города, которыми пользуется фид КХЛ: «Металлург **Мг**» и «Динамо **Мн**»
   находят «Металлург **Магнитогорск**» и «Динамо **Минск**» — сокращение
   проверяется как каркас из согласных (первая буква + остальные по порядку).
   Односимвольные сокращения («Динамо М») намеренно не угадываются: «М» подходит
   и к Москве, и к Минску. Тем же скорингом сверяется телепрограмма: команды
   сравниваются после нормализации (нижний регистр, ё→е, без кавычек и уточнений
   в скобках), время начала — с допуском ±30 минут по Москве.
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
  "khl_3001307": { "sporttv": "/hokkey/khokkey-kkhl-2026-2027-amur-ak-bars/" },
  "khl_3001347": { "url": "https://example.com/embed/stream", "title": "Запасной поток" }
}
```

У провайдера `matchtv` привязка — либо id канала (`matchtv`, `khl-prime`, `igra`,
`arena`, `premier`, `strana`, `boec`, `futbol-1` … `futbol-3`), либо прямая ссылка
на `.m3u8`; у `sporttv` — путь страницы передачи на sport-tv.by или её полный
адрес; у `setanta` — slug канала (`setantasportshd`, `setantasportsplushd`,
`setantasportsqazaqstan`, `setantasportgeorgia`) или прямая ссылка на поток. Поле
`url` подходит для любой ссылки и имеет приоритет над всем. Id канала
`khl` больше нет: живое зеркало КХЛ ТВ не тянет поток, поэтому профильный канал
лиги отдаёт Sport-TV.

Порядок в списке «Доступные трансляции» задаёт `rank()` в `streamResolver.js`:
подтверждённый эфир (`confirmed`: Sport-TV со страницей этого матча или
телеканал, сверенный с программой) → обычные потоки в порядке
`STREAM_RESOLVER_PROVIDERS` → внешние страницы (`kind: "link"`), которые
открываются в новой вкладке. Первый поток плеер запускает сам; карточка
`kind: "link"` вместо автозапуска показывает кнопку «Открыть трансляцию».
Несверенных эфиров телеканалов в списке больше нет вовсе (см. ниже), поэтому
в плеере не может оказаться ни случайный канал, ни пустой экран.

Провайдеры включаются через `STREAM_RESOLVER_PROVIDERS=sporttv,setanta,sportcast,liveball,matchtv`,
поиск целиком отключается переменной `STREAM_RESOLVER_DISABLED=1` (останутся только
записи из `db.json`).

Ограничения: это разбор чужих сайтов, поэтому при смене их вёрстки или API
провайдер может перестать находить матчи (плеер покажет «не найдено»). Sportcast
запрещает встраивание своих страниц (`X-Frame-Options: DENY`), а их собственный
плеер `embed.new.video` проверяет Referer и отвечает 403 — поэтому отдаётся
страница события (и VK-embed, если он включён флагом). В ленте Sportcast нет ни
одного матча КХЛ (только NHL и другие лиги), поэтому основным источником для КХЛ
служит Sport-TV, а резервом — телеканалы «Матч ТВ»: см. ниже.

### Sport-TV: телегид sport-tv.by с CDN

`server/src/services/streamSources/sporttvSource.js` берёт эфиры с белорусского
телегида `sport-tv.by`. На странице раздела (`/hokkey/`, `/futbol/`) лежит
расписание дня: время начала трансляции, названия команд и ссылка на страницу
передачи, а на самой странице — плеер Playerjs с прямой ссылкой на HLS
(`https://live1.sport-tv.by/live/<канал>/playlist.m3u8?wmsAuthSign=…`, подпись
живёт 180 минут).

Почему он стоит первым в `STREAM_RESOLVER_PROVIDERS`:

* **скорость** — потоки идут с CDN (десятки Мбит/с), тогда как открытые зеркала
  телеканалов из `CATALOGUE` отдают 1,5–2 Мбит/с. Живой эфир КХЛ ТВ весит
  6,2 Мбит/с, поэтому зеркало (`http://176.118.197.101/KHL/index.m3u8`, 1,6
  Мбит/с) видео показывало, но захлёбывалось и стояло на буферизации — из
  `CATALOGUE` оно убрано; с sport-tv.by тот же канал идёт 2,8 Мбит/с и играет
  без остановок;
* **каналы, которых нет в открытых списках** — КХЛ ТВ и КХЛ Прайм здесь есть
  живьём, тогда как пригодных зеркал этих каналов нет ни в `CATALOGUE`, ни в
  каталоге iptv-org;
* **нет мёртвых ссылок** — плеер появляется в разметке только тогда, когда эфир
  уже доступен, поэтому источник либо отдаёт живой поток, либо молчит, и
  отвечают остальные провайдеры.

Сопоставление: время трансляции сравнивается с началом матча (±45 минут —
телегид пишет начало эфира, обычно это на 10 минут раньше свистка), а названия
обеих команд должны найтись в заголовке передачи. Минск живёт по UTC+3 круглый
год, поэтому время не пересчитывается. Расписание кэшируется на 3 минуты,
страница передачи — на минуту (подпись всё равно приходит свежая при каждом
открытии матча). Поток помечается `confirmed: true`: страница посвящена этому
матчу, а поток в ней — его эфир, поэтому в списке он идёт раньше остальных и
плеер запускает именно его.

### Прямые эфиры телеканалов «Матч ТВ»

`server/src/services/streamSources/matchtvSource.js` отдаёт прямые эфиры
спортивных каналов холдинга (Матч ТВ, Матч! Игра, Матч! Арена, Матч! Премьер,
Матч! Страна, Матч! Боец, Матч! Футбол 1–3) как
HLS-потоки: клиент играет `.m3u8` сам через `hls.js`, а манифест и сегменты
идут через наш `/api/hls`.

Какие каналы показывать, решает **телепрограмма**, а не вид спорта:
`server/src/services/streamSources/matchtvGuide.js` разбирает
`https://matchtv.ru/tvguide?date=YYYY-MM-DD` — в SSR-разметке страницы лежит
сетка всех девяти каналов холдинга на выбранный день. Каждый канал сопоставляется
с матчем по трём правилам:

1. **Время** — `startTime` матча переводится в МСК (UTC+3) и сравнивается с
   началом передачи, допуск ±30 минут;
2. **Названия** — обе команды должны найтись в заголовке передачи после
   нормализации: нижний регистр, ё→е, кавычки `«»`/`"` и уточнения в скобках
   (`(Москва)`) выбрасываются, возрастной рейтинг `[6+]` тоже;
3. **Повторы** — передача в 00:00–05:59 не считается ночным эфиром, если сам
   матч идёт не ночью, а слово «повтор» в заголовке отбрасывает передачу сразу.

Найденные каналы подставляются в список с названием передачи («Матч ТВ · Футбол.
Fonbet Кубок России. "Оренбург" - "Спартак" (Москва). Прямая трансляция»).
**Ничего не найдено — каналов холдинга в списке нет вовсе**: «Матч ТВ» к
произвольному матчу не добавляется, и пометки «эфир канала, не сверенный с
программой» больше не существует. Исключений нет и для КХЛ: профильные каналы
лиги (КХЛ ТВ и КХЛ Прайм) отдаёт Sport-TV, поэтому к матчу КХЛ канал холдинга
подставляется только тогда, когда его показывает программа.

Страница программы кэшируется на 90 минут (одна загрузка на дату, параллельные
запросы ждут уже начатую), скачивается ещё при старте сервера
(`warmUpStreamProviders()` в `index.js`) и запрашивается с браузерным
`User-Agent`: без него сайт отдаёт заглушку «браузер устарел» вместо сетки.
Неудачный ответ кэшируется на 5 минут, чтобы упавший сайт не опрашивался при
каждом открытии плеера.

В `CATALOGUE` оставлены только адреса, проверенные живыми на момент коммита.
Канала КХЛ ТВ здесь нет: его зеркало отвечало манифестом, но отдавало 1,6 Мбит/с
при потоке 6,2 Мбит/с — проверку живости такой адрес проходит, а плеер на нём
стоит на буферизации, поэтому от зеркала отказались в пользу Sport-TV (см.
выше); второе зеркало (`http://31.148.48.15/KHL_TV/index.m3u8`) не отвечает
вовсе. У «КХЛ Прайм» и футбольных каналов живого зеркала тоже нет: они остаются
ради ручной привязки в `tv-channels.json`, а замену подставит каталог iptv-org.

**Почему зеркала, а не официальный плеер.** Официальный плеер канала
(`https://video.matchtv.ru/iframe/...`) встраивать бессмысленно: его потоки
привязаны к стране зрителя и отвечают «на территории вашей страны видео
недоступно». Поэтому берутся открытые интернет-зеркала каналов, а список зеркал
собирается из трёх частей:

| Часть | Что даёт |
| ----- | -------- |
| `CATALOGUE` в `matchtvSource.js` | проверенные вручную адреса; они же задают имена каналов и порядок «основной → запасной» |
| `server/tv-channels.json` | ручные привязки: `{"igra": ["http://…/Match_Igra_HD/index.m3u8"], "matchtv": "http://…"}` — файл читается на ходу, так что мёртвое зеркало лечится правкой без перезапуска сервера |
| `GET https://iptv-org.github.io/iptv/countries/ru.m3u` | публичный плейлист страны, который обновляет сообщество; берутся потоки только тех каналов, чьи `tvg-id` указаны в поле `feeds` |

Почему плейлист страны, а не `GET /api/streams.json`: тот же каталог в виде JSON
весит десятки мегабайт и на холодном кэше не укладывался в отведённые резолвером
15 секунд — провайдер просто отбрасывался. Плейлист страны (`ru.m3u`, ~100 КБ,
2–4 с) содержит только нужные каналы, а `tvg-id` там пишется с уровнем качества
(`KHL.ru@SD`), поэтому суффикс отбрасывается. Каналы без адреса и адреса, которые
плеер не откроет (`udp://`, `rtmp://`), пропускаются.

Проверка живости: мёртвых зеркал в интернете заметно больше, чем живых, и адреса
меняются, поэтому перед выдачей сервер запрашивает у зеркала манифест и оставляет
только ответившие `200` с `#EXTM3U` (проверка кэшируется на 5 минут — повторное
открытие плеера и соседние матчи сеть не дёргают). Проверяются четыре адреса
канала параллельно, и бюджет делится между проверенными вручную и найденными в
каталоге: иначе устаревший `CATALOGUE` занимал бы все слоты и зеркало-замена из
каталога никогда бы не проверялось.

Ответ читается только до первого `#EXTM3U` и соединение сразу рвётся: живой эфир
отдаётся бесконечно, а таймаут axios в Node считается по простою сокета и на
медленно текущем потоке не срабатывает вовсе. Поэтому у проверки жёсткий дедлайн
через `AbortController` (3,5 с) — без него одно зеркало держало весь провайдер
50 секунд вместо отведённых 15. Оба каталога (программа передач и `ru.m3u`)
скачиваются ещё при старте сервера (`warmUpStreamProviders()` в `index.js`):
первое открытие плеера не ждёт ни программу передач, ни плейлист.

Проверка программы описана выше: канал попадает в список только тогда, когда
сетка matchtv.ru подтверждает, что он показывает этот матч.

### Setanta Sports: каналы hqtv.su

`server/src/services/streamSources/setantaSource.js` — альтернативный вид
вещания для футбола: не страница агрегатора в чужом плеере, а прямой эфир
телеканала Setanta. Поток — обычный HLS (`.m3u8`, 1080p ≈3,8 Мбит/с, CORS у
зеркала открыт), клиент играет его сам через hls.js, манифест и сегменты идут
через `/api/hls`. В `STREAM_RESOLVER_PROVIDERS` источник стоит вторым, сразу
после Sport-TV: это тот же прямой эфир канала, но с битрейтом выше, чем у
открытых зеркал «Матч ТВ» (1,5–2 Мбит/с).

| Канал | Адрес на hqtv.su | Что показывает |
| ----- | ---------------- | -------------- |
| Setanta Sports 1 HD | `/setantasportshd` | АПЛ, Бундеслига, НБА |
| Setanta Sports 2 HD | `/setantasportsplushd` | Ла Лига, Лига 1, теннис, Формула-1 |
| Setanta Sports Qazaqstan | `/setantasportsqazaqstan` | те же АПЛ и Бундеслига (запасной поток) |

Setanta Sports Georgia в список не входит: у её страницы нет программы передач,
сверить эфир нечем, а неподтверждённый канал к матчу не подставляется. Хоккея в
сетке Setanta нет вовсе (ни КХЛ, ни NHL), поэтому источник включается только для
футбола и на матчах КХЛ/NHL молчит.

Как это работает:

* **сетка** — страница канала: `<div class="day-program">` с передачами
  (`data-start-timestamp` — метка Unix, поэтому пересчёт из московского времени
  не нужен, и название в `<span itemprop="name">`); кэш — 15 минут;
* **прямой эфир** — сайт помечает живые трансляции символом `⋗` в названии
  передачи. Сверка с лентой: помеченные передачи начинаются ровно в свисток
  (Эвертон – Ливерпуль 12:00Z, Арсенал – Манчестер Сити 16:30Z), а непомеченные —
  повторы «ровными» слотами (01:00, 03:00, 05:00 …). Повтор не считается эфиром
  матча, даже если команды в названии совпали;
* **ссылки на поток** — iframe-страница канала (`/iframe/<slug>`), где лежит
  `var streams=["https://…/index.m3u8", …]`. Страница отдаётся только с
  `Referer` самого канала (без него — 302 на `/off`), список зеркал меняется,
  поэтому он читается на ходу и кэшируется на минуту. Первым в списке обычно
  стоит мёртвый прокси (`cproxy.azurewebsites.net`, 404), вторым — рабочее
  зеркало, поэтому каждое зеркало проверяется запросом манифеста (HTTP 200 и
  `#EXTM3U`, результат кэшируется на 5 минут) — тот же приём, что у каналов
  «Матч ТВ». Пустой список означает, что эфира канала сейчас нет: источник
  молчит, и отвечают остальные провайдеры.

Сопоставление: название передачи делится на пару команд (приставка «вид спорта.
страна. турнир.» отбрасывается), пары сверяются `pairingScore` — названия клубов
сравниваются один к одному после транслитерации латиницы в кириллицу, — и
требуется, чтобы **обе** команды были похожи (`score` и `worst` не ниже
`STREAM_MATCH_MIN_SCORE`). Время эфира сравнивается с началом матча в пределах
±45 минут. Ничего не совпало — каналов Setanta в списке нет.

Ограничение: транслитерация не всесильна. «Liverpool» → «Ливерпул» и «Brighton»
→ «Брайтон» находятся, а «Newcastle United» → «ньюкастле унитед» против
«Ньюкасл Юнайтед» дают 0,64 при пороге 0,7, и такой матч остаётся без канала.
Лечится привязкой вручную (`"setanta": "setantasportshd"`) или общим понижением
`STREAM_MATCH_MIN_SCORE`.

### HLS-прокси

`server/src/services/hlsProxy.js` + `GET /api/hls?url=<ссылка>` (контроллер —
`controllers/hlsController.js`). Клиент не ходит в зеркало напрямую:

* манифест забирает сервер, подставляя браузерный `User-Agent` и `Referer`
  самого потока, и отдаёт его с нашего origin — CORS-заголовки зеркала больше не
  важны;
* все URI внутри плейлиста (варианты качества, сегменты, `#EXT-X-KEY`,
  `#EXT-X-MAP`) переписываются на этот же прокси, поэтому hls.js не уходит за
  ними в чужой домен;
* сегменты отдаются потоком, `Range` пробрасывается как есть (плеер докачивает
  куски живого эфира), upstream закрывается вместе с ответом.

Это же лечит `http://`-зеркала на https-странице: браузер блокирует такие
запросы как mixed content, а через наш прокси они идут с того же протокола.

Адреса `localhost`, `10.*`, `192.168.*`, `172.16–31.*` прокси не отдаёт (иначе
сервер стал бы открытым релеем в домашнюю сеть); `HLS_PROXY_ALLOWED_HOSTS`
сужает список до конкретных зеркал, `HLS_PROXY_ALLOW_PRIVATE=1` разрешает
локальные, `STREAM_HLS_PROXY=0` отключает прокси целиком и возвращает прямые
ссылки. Если прокси вернул ошибку, плеер один раз пробует прямой адрес зеркала.

### Плеер LiveBall: в кадре только матч

Страница матча LiveBall — это целый сайт: шапка, меню, блок ставок, Telegram и
реклама вокруг одного `<div id="player_block">`. Прямое встраивание показывает
всё это, поэтому страницу забирает сервер
(`server/src/services/embedProxy.js`) и делает четыре вещи:

1. **вырезает скрипт «анти-фрейм»** — в `<head>` страницы он проверяет
   `location.hostname` и при чужом домене вызывает `window.stop()` и переводит
   окно на `liveball.sx` (то есть внутри плеера страница мгновенно подменялась бы
   целым сайтом);
2. **добавляет `<base href="<наш origin>/">` и стиль** — видимым остаётся только
   `#player_block`, растянутый на весь кадр (`visibility`, а не `display`, чтобы
   плеер по-прежнему видел размеры элементов);
3. **отдаёт файлы сайта с нашего origin** — `/public/*` (скрипты плеера, стили,
   шрифты, иконки), `/albert`, `/favicon.ico` проксируются тем же сервисом
   (`getAsset`), а абсолютные ссылки `https://liveball.sx/` в разметке заменяются
   на наш origin;
4. **подменяет `fetch` / `XMLHttpRequest` / `sendBeacon` страницы** — её
   собственные запросы (`/api/match-live`, `/api/c/r` и т. п.) уходят на
   `/api/embed/liveball/raw`, то есть с нашего origin: так плеер не зависит от
   политики CORS сайта и сохраняет его cookie.

Почему без этого не работало (проверено в headless Chrome):

- **кросс-сайтовые подресурсы** сайт отдаёт с ошибкой, а браузер такие ответы
  блокирует (`net::ERR_BLOCKED_BY_ORB`, CORS) — не загружался даже скрипт,
  объявляющий функцию `_xrq`, из-за чего плеер не собирался и через 12 секунд
  сайт сам подменял `#player_block` сообщением «Трансляция не загрузилась»;
- **API сайта проверяет Referer**: без `Referer: https://liveball.sx/` запрос
  получает `403 {"errors":["forbidden"]}`, поэтому прокси подставляет этот
  заголовок сам;
- **плееру нужен адрес потока** — его отдаёт `/api/c/r` (страница забирает его
  XHR-ом через прокси), после чего hls.js играет плейлист с CDN уже напрямую.

Клиент открывает такую трансляцию по адресу из поля `embedUrl`, которое сервер
кладёт рядом с обычным `url` (см. `streamResolver.js`). Прокси ограничен хостом
`liveball.sx` и корректными путями: `/hockey/match/<id>`, `/match/<id>`, файлы
страницы (`/public/*`, `/albert`, `/favicon.ico`) и служебные запросы самой
страницы. Проверено на живых матчах КХЛ и футбола: плейлист и сегменты
(`video/mp2t`) приходят с 200, а `<video>` выходит на `readyState 4`.

## Логотипы турниров

Логотипы лиг собраны в одном месте — `server/src/services/leagueLogos.js`:

- футбол — эмблема из ответа провайдера (`competition.emblem` у
  football-data.org, `logo` соревнования у Flashscore), а если её нет — точный
  адрес на CDN football-data.org (имена файлов там не единообразны: `PL.png`,
  но `laliga.png` и `c111.png`);
- NHL — `assets.nhle.com`, КХЛ — логотип с `khl.ru`.

Провайдеры кладут картинку в контракт рядом с названием турнира: `leagueLogo` у
матчей и деталей, `logo` у турнирных таблиц и у `GET /api/standings`. Клиент
рисует их компонентом `TeamLogo.vue`, который при отсутствии картинки показывает
кружок с инициалами, поэтому новый провайдер ничего не ломает.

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
Если матч открыт из профиля команды и карточки в текущей выдаче нет, `App.vue`
подставляет снимок, собранный из деталей матча, — плеер всё равно получает id,
команды, статус и время старта.

Само обновление — **тихое** (`fetchMatches({ silent: true })` в `Header.vue`):
индикаторы загрузки не показываются, кнопки не блокируются, а список подменяется
только если сервер вернул другие данные — иначе реактивность не срабатывает вовсе
и карточки не перерисовываются. Спиннер (`MatchList.vue`) и текст ошибки видны
лишь тогда, когда показывать больше нечего, так что сбой фонового запроса не
подменяет уже загруженный список (ошибка остаётся в консоли).

## Глобальный поиск

Поле поиска живёт в шапке (`client/src/components/SearchBox.vue`) и ищет сразу по
трём сущностям уже загруженного приложения:

| Группа | Источник | Что открывается по клику |
| ------ | -------- | ------------------------ |
| Команды | лента `/api/matches` (id команды есть в каждой карточке) | профиль команды (`TeamProfile.vue`) |
| Матчи | лента `/api/matches` | Match Center (`MatchDetail.vue`) |
| Турниры | список лиг с таблицами (`STANDINGS_LEAGUES`) | турнирная таблица (`StandingsTable.vue`) |

Отдельного эндпоинта у поиска нет: лента (матчи ближайших дней — футбол, NHL, КХЛ)
и список турниров уже лежат в сторах, поэтому результаты появляются мгновенно —
без запросов к серверу и без ожидания ввода.

Клавиатура:

| Клавиши | Действие |
| ------- | -------- |
| `Ctrl K` (`⌘K` на macOS) | фокус в поле поиска |
| `/` | то же, когда фокус не в поле ввода |
| `↑` `↓` | перемещение по результатам |
| `Enter` | открыть выбранный результат |
| `Esc` | закрыть панель результатов |

Клик вне панели тоже закрывает список; запрос при этом не стирается, поэтому из
одних и тех же результатов можно открыть второй матч.

### Как название сравнивается с запросом

Матчи приходят из разных лент: футбол и NHL — латиницей («Arsenal FC»,
«Buffalo Sabres»), КХЛ — кириллицей («Амур», «Сибирь»). Поэтому
`client/src/utils/search.js` сравнивает запрос и название в обеих раскладках
сразу: «арсенал» находит «Arsenal FC», а «amur» — «Амур». Таблица транслитерации
та же, что в матчинге трансляций
(`server/src/services/streamSources/nameMatching.js`), — поиск и авто-подбор
плеера понимают названия одинаково.

Оценка одного слова запроса:

| Совпадение | Оценка | Пример |
| ---------- | ------ | ------ |
| слово целиком | 1 | «ливерпуль» → «Ливерпуль» |
| начало слова (от 3 букв) | 0.9 | «ман сити» → «Manchester City FC» |
| вхождение внутрь слова (от 5 букв) | 0.7 | «честер» → «Manchester City FC» |
| пара букв разницы (от 4 букв) | ≤ 0.69 | «баффало» → «Buffalo Sabres», «брюинз» → «Boston Bruins» |

Слова запроса объединяются по «И»: «арсенал манчестер» находит матч
«Arsenal — Manchester City», но не все матчи «Сити». В строке матча сравниваются
обе команды и турнир, поэтому «апл» поднимает все матчи лиги, а «кхл» — все матчи
КХЛ. Запрос короче двух букв результаты не показывает: по одной букве находится
половина ленты.

Названия, которые в русской ленте пишутся иначе, чем транслитерация латиницы
(«Ньюкасл» от «Newcastle», «Тоттенхем» от «Tottenham»), находятся по нечёткому
сравнению и стоят в выдаче ниже точных совпадений — как и в матчинге трансляций,
где такие пары проходит порог 0.7.

Проверка логики поиска — без сервера и браузера:

```bash
cd client
node smoke-search.mjs
```

