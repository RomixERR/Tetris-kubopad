# Паспорт проекта «Кубопад»

Сводка для разработки: кто за что отвечает, без кода.

## Архитектура в двух словах

```
index.html ──подключает──> engine.js ──> window.Kubopad ──> game.js
                │                                              │
             style.css ─классы/-id─────────────────────────────┘
```

Движок ничего не знает о DOM и рисовании; интерфейс ничего не решает о правилах.
Связь односторонняя: `game.js` вызывает методы `Engine` и читает `engine.view()`;
обратно — поток событий `onEvent(type, payload)`, на котором держатся звук, частицы и баннеры.

## Файлы

| Файл | Ответственность |
| --- | --- |
| `engine.js` | 100 % правил: спавн, движение, повороты с kick, гравитация, lock delay, фиксация, очистка, очки, уровни, конец игры. Работает в браузере и в Node |
| `game.js` | IIFE-слой вывода: canvas, клавиатура (DAS/ARR), тач-жесты и кнопки, частицы/тряска/вспышки/баннеры, синтез звука через WebAudio, DOM-статистика, оверлей, localStorage, главный цикл `requestAnimationFrame` |
| `index.html` | каркас интерфейса: три canvas (`#board`, `#hold`, `#next`), панель показателей, оверлей, тач-панель `#pad`, список клавиш; порядок подключения скриптов |
| `style.css` | тема (CSS-переменные в `:root`), сетка `.game` (3 колонки → 2 → 1), карточки `.card`, оверлей, чипы комбо/B2B, тач-панель при `pointer: coarse` |
| `README.md` | запуск, управление, правила, точки настройки |
| `package.json` | только `npm test`; зависимостей нет |
| `test/` | `engine.test.js` — юнит-тесты кривой скорости (пила); `ui.test.js` — синтаксис + проверка контракта id/атрибутов |

## engine.js

### Константы
`COLS` 10, `ROWS` 18, `HIDDEN` 2 (буфер сверху), `HEIGHT` = ROWS+HIDDEN,
`LOCK_DELAY` 500 мс, `MAX_RESETS` 15, `CLEAR_MS` 260 мс, `SOFT_DROP_MS` 30,
`SPEED_MS_START` 1000, `SPEED_MS_FLOOR` 80, `SPEED_CYCLE_PEAK` 500 000, `SPEED_CYCLE_RESET` 100 000,
`TYPES` (I J L O S T Z), `COLOR_ID` (тип → id блока в grid, 1…7),
`BASE_SHAPE` (текстовые шаблоны), `SHAPES[type][rot]` (матрицы 4 поворотов, rot 0 = спавн),
`KICKS_JLSTZ` / `KICKS_I` / `KICKS_180` (таблицы wall kick; Y смотрит вниз, поэтому смещения перевёрнуты относительно SRS),
`LINE_SCORES`, `T_SPIN_SCORES`, `MINI_SPIN_SCORES`, `PERFECT_SCORES`,
`T_FRONT` (какие углы 3×3 считаются «носом» T для полноценного спина).

### Функции модуля
`toMatrix` — текст шаблона → матрица 0/1;
`rotateCW` — поворот квадратной матрицы на 90°;
`makeRandom(seed)` — `Math.random` без зерна либо детерминированный LCG (для воспроизводимых партий).

### Класс `Engine`
Поля состояния: `rand`, `onEvent`, `grid[HEIGHT][COLS]` (0 пусто, иначе `COLOR_ID`),
`bag`, `queue` (5 фигур), `holdType`, `canHold`, `piece` (`{type, mat, rot, x, y}`),
`score`, `lines`, `level`, `pieceCount`, `combo` (−1 = нет цепочки), `b2b`, `spinStreak`,
`time`, `dropTimer`, `lockTimer`, `resets`, `clearTimer`, `clearing` (номера строк),
`pendingClear`, `lastAction` (`move`/`rotate`/`drop` — нужно для спинов),
`state` (`ready` | `playing` | `paused` | `over`), `overReason`.

Методы управления: `reset`, `start`, `pause`, `resume`, `togglePause`, `restart`, `gameOver(reason)`.
Действия игрока (все возвращают `false`, если действие невозможно): `move(dir)`, `rotate(dir)` — dir 1/−1/2,
`softDrop()` (+1 очко за клетку), `hardDrop()` (+2 за клетку, сразу `lock`), `hold()`.
Вспомогательные: `emit`, `takeFromBag` (7-bag), `playable()`, `collides(mat,x,y)`, `grounded()`,
`ghostY()`, `speedCycleScore()` (позиция в пилообразном цикле: если `score > SPEED_CYCLE_PEAK`,
зацикливает в `[RESET, PEAK]` с периодом `CYCLE = PEAK − RESET = 400 000`),
`dropInterval()` (линейная интерполяция от `SPEED_MS_START` к `SPEED_MS_FLOOR` по `speedCycleScore()/PEAK`;
пол: `[FLOOR, START]`), `fillFieldRows()`, `cellsOf(mat,x,y)`.
Внутренние: `resetLock()` (сброс таймера, но не более `MAX_RESETS`), `spawn(type)` (центр по X, верх в буфере; занятый спавн → top-out),
`nextPiece()`, `detectSpin()` (`'full'` | `'mini'` | `null`; требуется ≥3 занятых угла вокруг центра T и последний ход — поворот),
`lock()` (фиксация → lock-out при фиксации в буфере → подсчёт очков, B2B ×1.5, комбо 50×n×level, `spinStreak`),
`collapse()` (удаление строк, perfect clear + бонус, +2000 за тетрадо в B2B, спавн следующей),
`tick(dt)` (один кадр: таймер очистки, гравитация, lock delay), `clearProgress()`, `view()` (снимок для рендера; содержит `speedLevel` ∈ [1, 10] — дискретизация пилы для отображения).

События `emit`: `start`, `pause`, `resume`, `spawn`, `move`, `blocked`, `rotate`, `shiftDown` (кик с подъёмом → фигура опущена до опоры), `softDrop`, `hardDrop`, `lock`, `gravity`, `clear`, `levelUp`, `collapse`, `perfect`, `hold`, `gameOver`.

Экспорт: `KUBOPAD_ENGINE_API` (Engine, COLS, ROWS, HIDDEN, HEIGHT, TYPES, COLOR_ID, SHAPES, LOCK_DELAY, CLEAR_MS, SOFT_DROP_MS, SPEED_MS_START, SPEED_MS_FLOOR, SPEED_CYCLE_PEAK, SPEED_CYCLE_RESET) → `window.Kubopad` в браузере / `module.exports` в Node.

## game.js (IIFE, обращается к `window.Kubopad`)

Константы вида: `CELL` 26, `BOARD_W/H`, `MINI_CELL` 16, `HOLD_W/H`, `NEXT_COUNT` 3, `NEXT_W/H`;
настройка отзывчивости `DAS` 140, `ARR` 34, `SOFT` 32; палитра `STYLE[type] = {fill, light, dark}`;
`DANGER_ROWS` 2 — высота «красной зоны».

Ключевые переменные: `gctx`/`hctx`/`nctx` (контексты трёх canvas), `tiles` (Map тип → спрайт),
`fx {shake, flash}`, `particles[]`, `banner`, `dom` (кэш элементов по id, включая `holdCard`), `engine`, `best`,
`shownState` (последнее отрисованное состояние оверлея), `cellPx` (реальный размер клетки для жестов),
ввод: `dasDir`, `dasTimer`, `arrTimer`, `softHeld`, `softTimer`, `held`, `stroke` (`{x, y, t, steps, mode: 'idle'|'soft'}`);
ключи `BEST_KEY = kubopad.best`, `MUTE_KEY = kubopad.muted`.

Функции:
вид — `fit(canvas,w,h)` (DPR ≤ 2), `refit()` (resize);
спрайты — `roundRect`, `makeTile(style)` (градиент + блик + тень), `buildTiles()`, `drawGhostCell`, `drawBlockCell`;
поле — `drawBackground`, `highestFilledRow`, `drawDangerZone`, `drawView(view)` (блоки, анимация схлопывания строк, призрак, фигура, частицы, вспышка, баннер);
эффекты — `burst(row,color,power)`, `updateFx(dt)`, `drawParticles`, `showBanner(text,sub,ms,color)`, `drawBanner`;
превью — `drawMini(ctx,type,cx,cy,cell)`, `drawPreviews(view)`;
статистика — `fmtTime(ms)`, `updateStats(view)` (в т.ч. `#speed` ← `view.speedLevel`);
события — `onEvent(type,data)`: звук + тряска/вспышка + частицы + баннеры (Т-спин, тетрадо, комбо, идеальная очистка, уровень, конец) + запись рекорда;
оверлей — `syncOverlay(force)` (тексты под `ready`/`paused`/`over`, `body[data-state]`), `primaryAction()` (start/resume/restart);
ввод с клавиатуры — `pressDir`, `releaseDir`, `updateInput(dt)` (DAS→ARR, мягкий сброс), обработчики `keydown`/`keyup` по `event.code` (раскладка не важна), `toggleMute()`;
тач — `measure()`, обработчики `pointerdown/move/up/cancel` на `#board` (жесты: боковой сдвиг, вертикальный свайп вниз → удержание `softHeld` как ↓, тап → поворот; hardDrop из жеста убран), обработчик `pointerdown` на `#holdCard` → `engine.hold()`, таблица `padActions` + навешивание на `button[data-act]`;
цикл — `frame(now)`: `updateInput` → `engine.tick(dt)` (dt ≤ 50 мс) → `updateFx` → `view()` → отрисовка/статы/оверлей → `requestAnimationFrame`.

Зависимости от разметки: id `board`, `hold`, `holdCard`, `next`, `score`, `level`, `lines`, `time`, `best`, `speed`, `chipCombo`, `chipB2B`, `overlay`, `overlayTitle`, `overlayText`, `overlayButton`, `pad`, `muteBtn`, `pauseBtn`; у кнопок панели — атрибут `data-act` (`left`, `right`, `soft`, `hard`, `rotateCW`, `rotateCCW`, `rotate180`, `hold`). При переименовании нужны синхронные правки в `index.html` и в `dom`/`padActions`.

## index.html
`<body data-state>` — единственный переключатель внешнего вида состояний;
`.topbar` (заголовок + `#pauseBtn`, `#muteBtn`), `.game` = `.panel` (отложка `#holdCard` с `#hold` + показатели) / `.stage` (`#board` + `.overlay`, ниже `#pad`) / `.panel` (очередь + шпаргалка клавиш) / `.foot` с формулой очков.

## style.css
`:root` — палитра (`--bg`, `--panel`, `--line`, `--text`, `--dim`, `--accent`, `--good`, `--warn`, `--radius`);
`.wrap`, `.topbar`, `.btn`, `.game` (3 колонки), `.card`/`.stat`/`.chips`, `#board`/`#hold`/`#next`,
`.hold-card` (курсор pointer, `touch-action: manipulation`, `:active`-подсветка), `.overlay` + окраска заголовка по `body[data-state]`, `.keys`, `.foot`;
`.pad` скрыт и включается только при `pointer: coarse`;
брейкпоинты: `max-width 900px` (2 колонки через `grid-template-areas`), `540px` (1 колонка), `max-height 720px` (уплотнение).

## Точки расширения

- новые фигуры/механики — только `engine.js` (`BASE_SHAPE`, kick-таблицы, `SCORES`);
- визуал и звук — только `game.js` (`STYLE`, `fx`, `particles`, `sfx.play`);
- раскладка интерфейса — `index.html` + `style.css`, при этом править словарь `dom` и `padActions`;
- воспроизводимость партий: `new Engine({ seed })` (интерфейс сейчас играет без зерна);
- конфиги темпа: `LOCK_DELAY`/`CLEAR_MS`/`MAX_RESETS` в движке, `DAS`/`ARR`/`SOFT` в интерфейсе;
- кривая скорости: `SPEED_MS_START`, `SPEED_MS_FLOOR`, `SPEED_CYCLE_PEAK`, `SPEED_CYCLE_RESET` — все в `engine.js` в начале файла;
- тесты: `npm test` запускает `test/engine.test.js` (пила скорости) и `test/ui.test.js` (синтаксис + контракт id);
- отсутствуют: конфиг сборки/линтера, CI.

## Инварианты, которые нельзя ломать

1. `engine.js` не трогает DOM и глобальные браузерные объекты, кроме проверки `typeof window`.
2. Фигура не может остаться вне поля и пересечься с блоками — любая операция проходит через `collides`.
3. Кик с подъёмом обязан опустить фигуру до опоры (смещение вниз, событие `shiftDown`).
4. `view()` — единственный канал чтения для рендера; `onEvent` — единственный канал сигналов.
5. `tick(dt)` вызывается ровно один раз за кадр, dt ограничен сверху 50 мс.
6. Очки, линии и уровень меняются только внутри `lock`/`collapse`.
