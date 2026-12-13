# Trading Economics для TradeJS

[English](README.md)

Плагин сравнивает первое полученное значение показателя США с последним прогнозом рынка, известным до публикации. Например, при 175 тысячах новых рабочих мест и прогнозе в 160 тысяч отклонение составит +15 тысяч. Поздние исправления сохраняются отдельно.

| Показатель США                                     | Код Trading Economics | Поле TradeJS           | Единица       |
| -------------------------------------------------- | --------------------- | ---------------------- | ------------- |
| Базовый индекс потребительских цен за месяц        | `USACIRM`             | `coreCpiSurprisePp`    | п. п.         |
| Базовый дефлятор потребительских расходов за месяц | `USACPPIM`            | `corePceSurprisePp`    | п. п.         |
| Изменение занятости вне сельского хозяйства        | `NFP TCH`             | `payrollsSurpriseJobs` | рабочие места |
| Верхняя граница ставки ФРС                         | `FDTR`                | `policyRateSurprisePp` | п. п.         |

## Начните с наблюдения

Соберите пакет в его каталоге с Node.js 24 и Yarn 4. Для подключения нужны сборка [TradeJS](https://github.com/TradeJS-Dev/TradeJS) с поддержкой ADR 0012 и архив PostgreSQL. В TradeJS 3.1.30 этой возможности ещё нет.

```sh
corepack enable
yarn install --immutable
yarn checks
yarn pack -o tradejs-plugin-trading-economics-0.1.0.tgz
```

1. В тестовом Project установите пакет командой `yarn add file:../tradejs-plugin-trading-economics/tradejs-plugin-trading-economics-0.1.0.tgz`.
2. В `tradejs.config.ts` добавьте `'@tradejs/plugin-trading-economics'` в `dataProviders`. Укажите в `dataProviderScope` постоянное имя архива, уникальное для проекта и лицензии.
3. Импортируйте из пакета `observeInputs` и передайте его в `dataInputs` свечной стратегии. После сбора данных в `decision.inputs['trading-economics.calendar'].newsComparison` можно сравнить исходные признаки `baseline` и признаки с календарём `enriched`. Стратегия продолжит получать прежние новости.

## Соберите календарь

Убедитесь, что лицензия разрешает сохранять прогнозы и их версии. Передайте `TRADEJS_DATA_TRADING_ECONOMICS_API_KEY` только процессу сбора. Для [запроса по кодам](https://docs.tradingeconomics.com/economic_calendar/ticker/) ключ передаётся в [заголовке Authorization](https://docs.tradingeconomics.com/get_started/authentication/). Запустите команды из Project. Команда `data:sync` расходует квоту API, а `data:coverage` читает локальный архив.

```sh
today=$(node -p 'Math.floor(Date.now()/86400000)*86400000')
from=$((today - 86400000))
to=$((today + 3 * 86400000))
yarn exec tradejs data:sync --dataset trading-economics.calendar --subjects global --from "$from" --to "$to" --maxRequests 1
yarn exec tradejs data:coverage --dataset trading-economics.calendar --subjects global --from "$from" --to "$to"
```

Для повтора сохраните `snapshot` из отчёта. В `gaps` видны непокрытые интервалы. Даты указаны в миллисекундах UTC, правая граница исключается. Один запрос охватывает до 90 суток. Повторные запросы входят в лимит.

`planCollection(now)` возвращает задание и время следующей ежедневной проверки. Если позволяет квота, передайте вторым аргументом список подтверждённых времён публикаций в миллисекундах. Тогда функция предложит также проверки за десять минут до выхода и через минуту после него. Запуск планирует вызывающее приложение.

## Как читать результат

- [Снимок календаря](https://docs.tradingeconomics.com/economic_calendar/snapshot/) отражает данные на момент сбора. Для сравнения используется только `Forecast`. Если прогноз пуст, задан диапазоном или впервые получен вместе с фактом, отклонение отсутствует. Подробности есть в [описании полей](https://docs.tradingeconomics.com/economic_calendar/schema/).
- При совпадении показателя и периода или заседания приоритет имеют время и первый факт ведомства. Спорные события перечислены в `conflicts`. При оценочном времени или без подтверждения расписания дольше суток отсчёт в минутах отключается. Реакция BTC появляется после закрытия первой полной 15-минутной свечи после выпуска.
- `data:backfill` восстанавливает историю только для диагностики. Диапазон дат не подтверждает время доступа к прогнозу. Прежде чем использовать исторические значения, сверьте [архив поставщика](https://docs.tradingeconomics.com/economic_calendar/point-in-time/) с известными пересмотрами и проверьте условия лицензии.
- Чтобы передать данные стратегии, добавьте `'news'` в `contextRequirements.core` её манифеста. В `contextRequirements.dataProviders` объявите `trading-economics.calendar` с `schemaVersion: 1`, `projectionVersion: 1` и `fields: []`. Явно выберите режим `optional` или `required`. Для отката уберите привязку и остановите сбор. Архив проекта сохранится для повтора.

## Проверка с PostgreSQL

Из Project с подключением к тестовой базе в `.env` запустите проверку, подставив путь к собранному фреймворку. Тест использует временные таблицы и искусственные ответы HTTP.

```sh
export TRADEJS_FRAMEWORK_REPOSITORY_ROOT=/path/to/TradeJS
node --env-file=.env --test ../tradejs-plugin-trading-economics/test/archive.integration.mjs
```

[Лицензия MIT](LICENSE)
