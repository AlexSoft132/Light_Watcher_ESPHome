// Light Watcher: власна веб-сторінка для ESPHome web_server (js_include).
// Сторінка сама підключається до /events (SSE) і малює інтерфейс. Зовнішніх файлів і інтернету не потрібно.
(function () {
  'use strict';

  try {
    var ic = document.querySelector('link[rel~="icon"]');
    if (!ic) { ic = document.createElement('link'); ic.rel = 'icon'; document.head.appendChild(ic); }
    ic.type = 'image/svg+xml';
    ic.href = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+CiAgPHJlY3Qgd2lkdGg9IjY0IiBoZWlnaHQ9IjY0IiByeD0iMTQiIGZpbGw9IiMxNzIxM2EiLz4KICA8cGF0aCBkPSJNMzIgOWMtOS40IDAtMTcgNy4zLTE3IDE2LjYgMCA1LjYgMi43IDkuNiA2IDEyLjYgMS45IDEuOCAzIDMuNiAzIDZWNDZoMTZ2LTEuOGMwLTIuNCAxLjEtNC4yIDMtNiAzLjMtMyA2LTcgNi0xMi42QzQ5IDE2LjMgNDEuNDAwIDkgMzIgOXoiIGZpbGw9IiNmZmQ1NGEiLz4KICA8cGF0aCBkPSJNMjUgMjdjMC00IDMtNyA3LTciIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZmZjZjZiIgc3Ryb2tlLXdpZHRoPSIzIiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8cmVjdCB4PSIyNCIgeT0iNDguNTAwIiB3aWR0aD0iMTYiIGhlaWdodD0iNCIgcng9IjIiIGZpbGw9IiM4ZmExYzciLz4KICA8cmVjdCB4PSIyNyIgeT0iNTQiIHdpZHRoPSIxMCIgaGVpZ2h0PSIzLjUwMCIgcng9IjEuNzUwIiBmaWxsPSIjOGZhMWM3Ii8+Cjwvc3ZnPgo=';
  } catch (e) {}

  // ---------------------------------------------------------------- допоміжні функції
  function norm(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
  }

  function endsWith(s, suf) {
    return s.length >= suf.length && s.slice(-suf.length) === suf;
  }

  // 6 г 41 хв / 41 хв 5 с / 1 д 3 г
  function fmtDur(sec) {
    var s = Math.max(0, Math.floor(Number(sec) || 0));
    var d = Math.floor(s / 86400);
    var h = Math.floor((s % 86400) / 3600);
    var m = Math.floor((s % 3600) / 60);
    var x = s % 60;
    if (d) return d + ' д ' + h + ' г';
    if (h) return h + ' г ' + m + ' хв';
    if (m) return m + ' хв ' + x + ' с';
    return x + ' с';
  }

  // "09.11.2026 12:56:39" -> Date (за часом браузера) або null
  function parseDT(s) {
    var m = /(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2}):(\d{2})/.exec(s || '');
    if (!m) return null;
    return new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +m[6]);
  }

  // "21:00" / "02:00 (завтра)" -> скільки секунд залишилось (від'ємне = час минув) або null
  function remainingTo(str, nowMs) {
    var m = /(\d{1,2}):(\d{2})/.exec(str || '');
    if (!m) return null;
    var now = new Date(nowMs);
    var t = new Date(now.getFullYear(), now.getMonth(), now.getDate(), +m[1], +m[2], 0);
    if (/завтра/.test(str)) {
      t.setDate(t.getDate() + 1);
    } else if (+m[1] === 0 && +m[2] === 0) {
      t.setDate(t.getDate() + 1); // 00:00 = кінець сьогоднішньої доби
    }
    return (t.getTime() - nowMs) / 1000;
  }

  // Лінія графіка напруги (SVG polyline)
  function spark(arr, w, h) {
    if (!arr || arr.length < 2) return '';
    var min = Math.min.apply(null, arr);
    var max = Math.max.apply(null, arr);
    if (max - min < 0.2) {
      var mid = (max + min) / 2;
      min = mid - 0.1;
      max = mid + 0.1;
    }
    var pts = arr.map(function (v, i) {
      var x = (i * (w / (arr.length - 1))).toFixed(1);
      var y = (h - 2 - ((v - min) / (max - min)) * (h - 4)).toFixed(1);
      return x + ',' + y;
    }).join(' ');
    return '<polyline points="' + pts + '" fill="none" stroke="#5b9bff" stroke-width="2" ' +
      'stroke-linejoin="round" stroke-linecap="round"/>';
  }

  // ---------------------------------------------------------------- налаштування (шестерня)
  function lenChk(min, max, name) {
    return function (x) {
      return x.length >= min && x.length <= max ? '' : name + ': від ' + min + ' до ' + max + ' символів';
    };
  }

  var REGIONS = [
    ['off', 'Без графіка (не використовувати)'],
    ['kyiv', 'м. Київ (ДТЕК)'],
    ['kyiv-region', 'Київська область (ДТЕК)'],
    ['dnipro', 'Дніпро та область (ДТЕК)'],
    ['odesa', 'Одеса та область (ДТЕК)'],
    ['vinnytsia', 'Вінницька область'],
    ['zhytomyr', 'Житомирська область'],
    ['zaporizhzhia', 'Запорізька область'],
    ['lviv', 'Львівська область'],
    ['ivano-frankivsk', 'Івано-Франківська область'],
    ['ternopil', 'Тернопільська область'],
    ['zakarpattia', 'Закарпатська область'],
    ['khmelnytskyi', 'Хмельницька область'],
    ['chernihiv', 'Чернігівська область'],
    ['cherkasy', 'Черкаська область'],
    ['poltava', 'Полтавська область'],
    ['kharkiv', 'Харківська область'],
    ['rivne', 'Рівненська область'],
    ['mykolaiv', 'Миколаївська область'],
    ['volyn', 'Волинська область'],
    ['kirovohrad', 'Кіровоградська область'],
    ['sumy', 'Сумська область'],
    ['chernivtsi', 'Чернівецька область'],
    ['dnipro-cek', 'Дніпро (ЦЕК, дані з Telegram-каналу)']
  ];
  var GROUPS = [];
  for (var ga = 1; ga <= 6; ga++) {
    for (var gb = 1; gb <= 2; gb++) GROUPS.push(['GPV' + ga + '.' + gb, 'Черга ' + ga + '.' + gb]);
  }
  for (var gc = 7; gc <= 18; gc++) GROUPS.push(['GPV' + gc + '.1', 'Черга ' + gc + '.1 (Дніпро)']);

  var FIELDS = [
    { id: 'wifi_ssid', sec: false, grp: 'wifi', sect: 'Wi-Fi', label: 'Назва мережі (SSID)',
      note: 'Оберіть мережу зі списку «Мережі поблизу» або введіть назву вручну. Плата працює лише з Wi-Fi 2,4 ГГц. Список оновлюється під час пошуку мережі платою, тож за потреби зачекайте до хвилини.',
      chk: lenChk(1, 32, 'SSID') },
    { id: 'wifi_password', sec: true, grp: 'wifi', sect: 'Wi-Fi', label: 'Пароль Wi-Fi',
      chk: lenChk(8, 63, 'Пароль Wi-Fi') },
    { id: 'wifi_power', sec: false, grp: 'wpower', sect: 'Wi-Fi', label: 'Потужність передавача Wi-Fi',
      type: 'select', opts: [
        ['8.5', '8,5 дБ: за замовчуванням, найстабільніше'], ['11', '11 дБ'], ['13', '13 дБ'], ['15', '15 дБ'],
        ['17', '17 дБ'], ['18.5', '18,5 дБ'], ['20', '20 дБ: максимум']],
      note: 'Діє одразу, без перезавантаження. Збільшуйте, лише якщо сигнал слабкий (наприклад, із зовнішньою антеною). Нове значення плата перевіряє: якщо за 10 хв не було 3 хв стабільного зв’язку, вона сама повертає попереднє. Якщо Wi-Fi рветься або плата перезавантажується під час передачі, поверніть 8,5.',
      chk: function (x) { return /^(8\.5|11|13|15|17|18\.5|20)$/.test(x) ? '' : 'Потужність: 8.5, 11, 13, 15, 17, 18.5 або 20'; } },
    { id: 'ap_password', sec: true, grp: 'access', sect: 'Запасна точка доступу (Light-Watcher-Setup)',
      label: 'Пароль точки доступу', chk: lenChk(8, 63, 'Пароль точки доступу') },
    { id: 'web_username', sec: false, grp: 'access', sect: 'Доступ до сторінки', label: 'Логін',
      chk: lenChk(1, 32, 'Логін') },
    { id: 'web_password', sec: true, grp: 'access', sect: 'Доступ до сторінки', label: 'Пароль',
      chk: lenChk(4, 64, 'Пароль сторінки') },
    { id: 'web_port', sec: false, grp: 'port', sect: 'Доступ до сторінки', label: 'Порт сторінки',
      note: 'Порт для зовнішнього підключення. Змінюється після перезавантаження плати. Не використовуйте 6053 і 3232.',
      chk: function (x) {
        var n = /^\d+$/.test(x) ? parseInt(x, 10) : -1;
        var ok = n === 80 || (n >= 1024 && n <= 65535 && n !== 6053 && n !== 3232);
        return ok ? '' : 'Порт: 80 або 1024–65535 (крім 6053 і 3232)';
      } },
    { id: 'ota_password', sec: true, grp: 'access', sect: 'Оновлення прошивки (OTA)', label: 'Пароль OTA',
      chk: lenChk(4, 64, 'Пароль OTA') },
    { id: 'telegram_token', sec: true, grp: 'tg', sect: 'Telegram', label: 'Токен бота',
      chk: function (x) {
        return /^\d{6,}:[A-Za-z0-9_-]{30,}$/.test(x) ? '' : 'Токен бота має вигляд 123456789:AAxxxxxxxx…';
      } },
    { id: 'telegram_chat_id', sec: false, grp: 'tg', sect: 'Telegram', label: 'Chat ID власника',
      chk: function (x) { return /^-?\d{5,}$/.test(x) ? '' : 'Chat ID: лише цифри (для групи починається з -)'; } },
    { id: 'telegram_group_id', sec: false, grp: 'tg', sect: 'Telegram', label: 'Group ID (необов\'язково)',
      note: 'Залиште порожнім, щоб не надсилати в групу/канал.',
      chk: function (x) { return x === '' || /^-?\d{5,}$/.test(x) ? '' : 'Group ID: лише цифри або порожньо'; } },
    { id: 'outage_region', sec: false, grp: 'sched', sect: 'Графік відключень', label: 'Регіон',
      type: 'select', custom: true, req: true, opts: REGIONS,
      note: 'Дані з відкритих JSON на GitHub. «Без графіка»: лише сповіщення про світло, без нагадувань. Якщо «Графік (Schedule Status)» показує код 404, перевірте регіон або виберіть «Інший» і введіть код.',
      chk: function (x) {
        return /^(?:(?:oe|vn)\/[A-Za-z0-9_-]{3,50}|[a-z0-9-]{2,40})$/.test(x) ? '' :
          'Регіон: kyiv-region, oe/<ім\'я файлу> або vn/<ім\'я файлу> (латиниця, цифри, дефіс)';
      } },
    { id: 'schedule_image', sec: false, grp: 'sched', sect: 'Графік відключень', label: 'Картинка графіка в Telegram',
      type: 'select', opts: [
        ['changes', 'Кольорова при зміні графіка (додане червоним, скасоване зеленим), інакше з графіком на тиждень'],
        ['weekly', 'З графіком можливих відключень на тиждень'],
        ['days', 'Звичайний: сьогодні і завтра'],
        ['none', 'Без картинки']],
      note: 'Вигляд залежить від регіону: перевірте кнопкою «Тест графіка» (вкладка «Тест»). Для Вінниці завжди картинка на сьогодні і завтра.',
      chk: function (x) { return /^(changes|weekly|days|none)$/.test(x) ? '' : 'Картинка: changes, weekly, days або none'; } },
    { id: 'daily_image', sec: false, grp: 'sched', sect: 'Графік відключень', label: 'Картинка щоденного повідомлення (00:05)',
      type: 'select', opts: [
        ['days', 'Таблиця на сьогодні'],
        ['weekly', 'З графіком можливих відключень на тиждень'],
        ['none', 'Без картинки']],
      note: 'Для Вінниці завжди таблиця на сьогодні і завтра.',
      chk: function (x) { return /^(days|weekly|none)$/.test(x) ? '' : 'Картинка: days, weekly або none'; } },
    { id: 'schedule_mode', sec: false, grp: 'sched', sect: 'Графік відключень', label: 'Повідомлення про зміну графіка',
      type: 'select', opts: [
        ['replace', 'Замінювати: старі години закреслені, попереднє повідомлення за той самий день видаляється (останнє за день лишається)'],
        ['all', 'Усі повідомлення: приходять усі, нічого не видаляється']],
      note: 'Для видалення в групі чи каналі боту потрібне право «Видалення повідомлень».',
      chk: function (x) { return /^(replace|all)$/.test(x) ? '' : 'Режим: replace або all'; } },
    { id: 'schedule_sender', sec: false, grp: 'sched', sect: 'Графік відключень', label: 'Хто надсилає графіки в Telegram',
      type: 'select', opts: [
        ['board', 'Плата (сама, зі своїм токеном)'],
        ['server', 'Сервер (спільний бот проєкту; плата надсилає лише сповіщення про світло)']],
      note: 'Для «Сервер» підключіть чат у панелі сервера (Telegram). Нагадування про відключення теж надсилає той, кого вибрано.',
      chk: function (x) { return /^(board|server)$/.test(x) ? '' : 'Відправник: board або server'; } },
    { id: 'weekly_report', sec: false, grp: 'sched', sect: 'Графік відключень', label: 'Тижневий звіт про світло',
      type: 'select', opts: [
        ['on', 'Надсилати: щонеділі о 23:30 картинка зі статистикою за тиждень'],
        ['off', 'Не надсилати']],
      note: 'Звіт формує сервер за подіями світла і планом, а надсилає плата (або сервер, якщо він надсилає графіки). Те саме налаштування є в панелі сервера.',
      chk: function (x) { return /^(on|off)$/.test(x) ? '' : 'Звіт: on або off'; } },
    { id: 'outage_district', sec: false, grp: 'sched', sect: 'Графік відключень', label: 'Район для оголошень оператора (необов\'язково)',
      note: 'Оператор пише одне повідомлення на всю область («знеструмлено Обухівський район»). Якщо тут вказати свій район (наприклад, Білоцерківський), оголошення про інші райони не надходитимуть. Порожньо: надходять усі. Можна кілька через кому. Район не названо в тексті: надходить усім.',
      chk: function (x) { return x.length <= 60 && /^[A-Za-z\u0400-\u04FF\u0490\u0491 ,;'-]*$/.test(x) ? '' : 'Район: лише літери, до 60 символів'; } },
    { id: 'outage_group', sec: false, grp: 'sched', sect: 'Графік відключень', label: 'Черга (група)',
      type: 'select', custom: true, req: true, opts: GROUPS,
      note: 'Графік оновиться одразу після збереження. Для Києва черги мають вигляд GPV1.1 … GPV60.1: виберіть «Інший…» і введіть свою.',
      chk: function (x) { return /^GPV\d{1,2}\.\d$/.test(x) ? '' : 'Черга має вигляд GPV3.2'; } }
  ];
  // Імена сутностей, як у YAML (REST API ESPHome 2026.7+ приймає лише їх)
  var ENAMES = {
    wifi_ssid: 'WiFi SSID', wifi_password: 'WiFi Password', ap_password: 'AP Password', web_username: 'Web Username',
    web_password: 'Web Password', web_port: 'Web Port', ota_password: 'OTA Password', telegram_token: 'Telegram Token',
    telegram_chat_id: 'Telegram Chat ID', telegram_group_id: 'Telegram Group ID', outage_region: 'Outage Region',
    schedule_image: 'Schedule Image', schedule_mode: 'Schedule Messages', daily_image: 'Daily Image', outage_group: 'Outage Group', outage_district: 'Outage District', schedule_sender: 'Schedule Sender', weekly_report: 'Weekly Report', wifi_power: 'Wi-Fi Power'
  };
  for (var en = 0; en < FIELDS.length; en++) FIELDS[en].ename = ENAMES[FIELDS[en].id] || FIELDS[en].id;
  var REQUIRED = { wifi_ssid: 1, wifi_password: 1, web_username: 1, web_password: 1, telegram_token: 1, telegram_chat_id: 1 };
  for (var q = 0; q < FIELDS.length; q++) {
    if (REQUIRED[FIELDS[q].id]) FIELDS[q].req = true;
  }

  // Для автотестів
  var api = { norm: norm, fmtDur: fmtDur, parseDT: parseDT, remainingTo: remainingTo, spark: spark, FIELDS: FIELDS };
  if (typeof window !== 'undefined') window.LW = api;
  if (typeof document === 'undefined' || !document.body) return;

  // ---------------------------------------------------------------- вигляд
  var CSS = '' +
    ':root{--bg:#0b0f17;--card:#151a24;--line:#232b3a;--text:#eef1f6;--muted:#8b94a7;' +
    '--green:#3ccf74;--red:#ef4b55;--amber:#f5a524;--blue:#5b9bff}' +
    '*{box-sizing:border-box}' +
    'html,body{margin:0;background:var(--bg);color:var(--text);' +
    'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif}' +
    '.wrap{max-width:880px;margin:0 auto;padding:18px 16px 40px}' +
    'header{display:flex;justify-content:space-between;align-items:center;margin-bottom:16px}' +
    'h1{margin:0;font-size:22px;font-weight:700}' +
    '.host{font-size:13px;color:var(--muted);display:flex;align-items:center;gap:8px}' +
    '.dot{width:9px;height:9px;border-radius:50%;background:#555;display:inline-block}' +
    '.dot.on{background:var(--green);box-shadow:0 0 8px var(--green)}' +
    '.dot.off{background:var(--red)}' +
    '.card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:18px 20px;margin-bottom:14px}' +
    '.hero{display:flex;gap:28px;align-items:center;flex-wrap:wrap;padding:26px}' +
    '.ring{position:relative;width:170px;height:170px;flex:none}' +
    '.ring svg{width:100%;height:100%}' +
    '.track{fill:none;stroke:#222a38;stroke-width:11}' +
    '.arc{fill:none;stroke:var(--muted);stroke-width:11;stroke-linecap:round;' +
    'stroke-dasharray:0 327;transition:stroke-dasharray .6s,stroke .4s}' +
    '.ringtxt{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center}' +
    '.ico{font-size:50px;line-height:1}' +
    '.ringsub{font-size:12px;color:var(--muted);margin-top:6px;min-height:14px}' +
    '.heroinfo{flex:1;min-width:220px}' +
    '.badge{display:inline-block;padding:6px 12px;border-radius:999px;font-size:13px;font-weight:700;' +
    'background:#222a38;color:var(--muted)}' +
    '.badge.on{background:#17382a;color:var(--green)}' +
    '.badge.off{background:#40191d;color:var(--red)}' +
    '.big{font-size:40px;font-weight:800;margin:12px 0 2px}' +
    '.muted{color:var(--muted);font-size:14px}' +
    '.line{margin-top:10px;font-size:15px}' +
    '.line b{font-weight:700}' +
    '.ct{font-size:14px;color:var(--muted);margin-bottom:12px}' +
    '.tlname{font-size:12px;color:var(--muted);margin:8px 0 4px}' +
    '.tl{position:relative;display:flex;height:22px;border-radius:7px;overflow:hidden;gap:1px;background:#10141c}' +
    '.tl i{flex:1;background:#2a3140}' +
    '.tl i.s0{background:#1d4a34}' +
    '.tl i.s1{background:var(--red)}' +
    '.tl i.s2{background:var(--amber)}' +
    '.tl i.s3{background:#2a3140}' +
    '.now{position:absolute;top:-2px;bottom:-2px;width:2px;background:#fff;box-shadow:0 0 6px #fff;z-index:2}' +
    '.hours{display:flex;justify-content:space-between;font-size:11px;color:var(--muted);margin-top:4px}' +
    '.legend{display:flex;gap:16px;flex-wrap:wrap;margin-top:12px;font-size:12px;color:var(--muted)}' +
    '.legend span:before{content:"";display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;' +
    'background:var(--c);vertical-align:-1px}' +
    '.na{font-size:13px;color:var(--muted);padding:6px 0}' +
    '.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:14px}' +
    '.grid .card{margin:0}' +
    '.cl{font-size:13px;color:var(--muted)}' +
    '.cv{font-size:30px;font-weight:800;margin-top:6px}' +
    '.cv small{font-size:14px;font-weight:600;color:var(--muted);margin-left:4px}' +
    '.cs{font-size:13px;color:var(--muted);margin-top:4px;word-break:break-word}' +
    '.cv.t{font-size:18px;font-weight:700}' +
    '.cv{word-break:break-word}' +
    '.sp{width:100%;height:42px;margin-top:8px}' +
    '.tabs{display:flex;justify-content:center;flex-wrap:wrap;gap:10px;margin-bottom:14px}' +
    '.tab{background:var(--card);border:1px solid var(--line);color:var(--muted);border-radius:14px;' +
    'width:62px;height:54px;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0;font-family:inherit}' +
    '.tab svg{width:26px;height:26px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}' +
    '.tab:hover{border-color:#34405a;color:var(--text)}' +
    '.tab.on{background:#1b2740;border-color:var(--blue);color:#fff}' +
    '.ph{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px}' +
    '.ph .ct{margin:0}' +
    '.mini,.btn{background:#1b2740;border:1px solid #2c3b5c;color:#fff;border-radius:10px;padding:8px 14px;' +
    'cursor:pointer;font-family:inherit;font-size:14px}' +
    '.mini:hover,.btn:hover{border-color:var(--blue)}' +
    '.btn{margin:12px 8px 0 0;padding:10px 16px}' +
    'a.btn{display:inline-block;text-decoration:none}' +
    '.btn:disabled{opacity:.5;cursor:default}' +
    '.log{height:340px;overflow:auto;background:#0d1118;border:1px solid var(--line);border-radius:10px;' +
    'padding:10px;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;word-break:break-all}' +
    '.lE{color:#ff6b73}.lW{color:#f5a524}.lI{color:#9fe3b4}.lC{color:#7fd0e8}.lS{color:#7aa7ff}.lD,.lV{color:#8b94a7}' +
    '.bar{height:8px;background:#222a38;border-radius:6px;margin-top:14px;overflow:hidden}' +
    '.bar i{display:block;height:100%;width:0;background:var(--blue);transition:width .2s}' +
    'input[type=file]{display:block;margin-top:12px;color:var(--muted);max-width:100%}' +
    '.mgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}' +
    '.mc{background:#10141c;border:1px solid var(--line);border-radius:14px;padding:14px 16px}' +
    '.cs b{color:var(--text)}' +
    '.gear{background:transparent;border:1px solid var(--line);color:var(--text);border-radius:10px;' +
    'width:34px;height:34px;font-size:18px;cursor:pointer;line-height:1;padding:0}' +
    '.gear:hover{border-color:var(--blue)}' +
    '.modal{position:fixed;left:0;top:0;right:0;bottom:0;background:rgba(0,0,0,.7);display:none;' +
    'align-items:flex-start;justify-content:center;overflow:auto;padding:18px;z-index:50}' +
    '.mbox{background:var(--card);border:1px solid var(--line);border-radius:18px;width:100%;max-width:560px;' +
    'padding:20px 22px;margin:auto}' +
    '.mh{display:flex;justify-content:space-between;align-items:center}' +
    '.mh h2{margin:0;font-size:19px}' +
    '.fs{margin-top:18px}' +
    '.fs h3{margin:0 0 4px;font-size:14px;color:var(--blue);font-weight:700}' +
    '.fl{display:block;font-size:12px;color:var(--muted);margin:10px 0 4px}' +
    '.fi{width:100%;background:#0d1118;border:1px solid var(--line);color:var(--text);border-radius:10px;' +
    'padding:10px 12px;font-size:15px;font-family:inherit}' +
    '.fi:focus{outline:none;border-color:var(--blue)}' +
    '.fn{font-size:12px;color:var(--muted);margin-top:4px}' +
    '.merr{color:var(--red);font-size:13px;margin-top:12px;white-space:pre-line}' +
    '.mmsg{color:var(--green);font-size:13px;margin-top:12px;white-space:pre-line}' +
    '.mst{font-size:12px;color:var(--muted);margin-top:10px}' +
    '.mfoot{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}' +
    '.mfoot .btn{margin:0}' +
    '.btn.warn{border-color:#5a2a2e;background:#2a1519}';

  var HTML = '' +
    '<div class="wrap">' +
    '<header><h1>Світло</h1><div class="host"><span id="host"></span><i id="dot" class="dot"></i>' +
    '<button class="gear" id="gear" type="button" title="Налаштування">⚙</button></div></header>' +

    '<section class="card hero">' +
    '<div class="ring"><svg viewBox="0 0 120 120">' +
    '<circle class="track" cx="60" cy="60" r="52"></circle>' +
    '<circle class="arc" id="arc" cx="60" cy="60" r="52" transform="rotate(-90 60 60)"></circle></svg>' +
    '<div class="ringtxt"><div class="ico" id="ico">⚡</div><div class="ringsub" id="ringsub"></div></div></div>' +
    '<div class="heroinfo"><span class="badge" id="badge">Завантаження…</span>' +
    '<div class="big" id="big">—</div><div class="muted" id="cap"></div>' +
    '<div class="line" id="l1"></div><div class="line" id="l2"></div></div>' +
    '</section>' +

    '<section class="card"><div class="ct">Графік відключень</div>' +
    '<div id="tlbox">' +
    '<div class="tlname">Сьогодні</div><div class="tl" id="tl0"><b class="now" id="now"></b></div>' +
    '<div class="tlname">Завтра</div><div class="tl" id="tl1"></div>' +
    '<div class="hours"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>' +
    '<div class="legend"><span style="--c:#ef4b55">відключення</span>' +
    '<span style="--c:#f5a524">можливо</span><span style="--c:#1d4a34">світло є</span></div></div>' +
    '<div class="na" id="tlna" style="display:none">Графік ще не завантажено</div>' +
    '</section>' +

    '<div class="tabs">' +
    '<button class="tab" id="b_logs" type="button" title="Логи" aria-label="Логи"><svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg></button><button class="tab" id="b_upd" type="button" title="Оновлення" aria-label="Оновлення"><svg viewBox="0 0 24 24"><path d="M12 4v11"/><path d="M7 11l5 5 5-5"/><path d="M5 20h14"/></svg></button><button class="tab" id="b_diag" type="button" title="Діагностика" aria-label="Діагностика"><svg viewBox="0 0 24 24"><path d="M3 12h4l3-8 4 16 3-8h4"/></svg></button><button class="tab" id="b_test" type="button" title="Тест" aria-label="Тест"><svg viewBox="0 0 24 24"><path d="M9 3h6"/><path d="M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3"/><path d="M7.5 15h9"/></svg></button><button class="tab" id="b_tg" type="button" title="Telegram" aria-label="Telegram"><svg viewBox="0 0 24 24"><path d="M21 4L3 11l6 2 2 6 3-4 5 4z"/><path d="M9 13l12-9"/></svg></button></div>' +

    '<section class="card" id="p_logs" style="display:none">' +
    '<div class="ph"><div class="ct">Журнал пристрою (з моменту відкриття сторінки)</div>' +
    '<button class="mini" id="logclear" type="button">Очистити</button></div>' +
    '<div class="log" id="log"></div></section>' +

    '<section class="card" id="p_upd" style="display:none">' +
    '<div class="ct">Оновлення прошивки</div>' +
    '<div class="cs">Поточна версія: <b id="u_fw">—</b></div>' +
    '<div class="cs">Виберіть файл <b>firmware.ota.bin</b>. ' +
    'Після завантаження плата сама перезавантажиться.</div>' +
    '<input type="file" id="fw" accept=".bin">' +
    '<button class="btn" id="fwgo" type="button">Оновити</button>' +
    '<div class="bar"><i id="fwbar"></i></div><div class="cs" id="fwmsg"></div></section>' +

    '<section class="card" id="p_diag" style="display:none"><div class="mgrid">' +
    '<div class="mc"><div class="cl">Відключень</div><div class="cv" id="v_count">—</div></div>' +
    '<div class="mc"><div class="cl">Напруга на вході</div><div class="cv" id="v_volt">—</div>' +
    '<svg class="sp" id="sp" viewBox="0 0 200 42" preserveAspectRatio="none"></svg></div>' +
    '<div class="mc"><div class="cl">Останнє відключення</div><div class="cv t" id="v_lo">—</div></div>' +
    '<div class="mc"><div class="cl">Останнє відновлення</div><div class="cv t" id="v_lr">—</div></div>' +
    '<div class="mc"><div class="cl">Wi-Fi сигнал</div><div class="cv" id="v_wifi">—</div></div>' +
    '<div class="mc"><div class="cl">Час роботи пристрою</div><div class="cv t" id="v_up">—</div></div>' +
    '<div class="mc"><div class="cl">Telegram</div><div class="cv t" id="v_tg">—</div>' +
    '<div class="cs" id="v_del"></div></div>' +
    '<div class="mc"><div class="cl">Графік (outage-data-ua)</div><div class="cv t" id="v_sch">—</div>' +
    '<div class="cs" id="v_rem"></div></div>' +
    '<div class="mc"><div class="cl">Версія прошивки</div><div class="cv t" id="v_fw">—</div></div>' +
    '<div class="mc"><div class="cl">IP адреса</div><div class="cv t" id="v_ip">—</div></div>' +
    '<div class="mc"><div class="cl">Вільна пам\'ять (heap)</div><div class="cv t" id="v_heap">—</div></div>' +
    '<div class="mc"><div class="cl">Найбільший вільний блок</div><div class="cv t" id="v_block">—</div>' +
    '<div class="cs">Для TLS (Telegram, GitHub) потрібно близько 50 КБ</div></div>' +
    '<div class="mc"><div class="cl">Найдовша ітерація циклу</div><div class="cv t" id="v_loop">—</div>' +
    '<div class="cs">Показує «зависання» плати під час HTTP-запитів</div></div>' +
    '</div></section>' +

    '<section class="card" id="p_test" style="display:none">' +
    '<div class="ct">Тестові відправлення</div>' +
    '<button class="btn" id="t_tg" type="button">Тест Telegram</button>' +
    '<button class="btn" id="t_del" type="button">Тест автовидалення (1 хв)</button>' +
    '<button class="btn" id="t_sch" type="button">Тест графіка</button>' +
    '<button class="btn" id="t_daily" type="button">Тест щоденного</button>' +
    '<div class="cs" id="t_msg"></div>' +
    '<div class="mgrid" style="margin-top:14px">' +
    '<div class="mc"><div class="cl">Telegram</div><div class="cv t" id="t_tgs">—</div></div>' +
    '<div class="mc"><div class="cl">Видалення</div><div class="cv t" id="t_dels">—</div></div>' +
    '<div class="mc"><div class="cl">Графік</div><div class="cv t" id="t_schs">—</div></div>' +
    '</div></section>' +

    '<section class="card" id="p_tg" style="display:none">' +
    '<div class="ct">Підключення Telegram (спільний бот сервера)</div>' +
    '<div class="cs" id="g_none">Посилання з\'являться після першого зв\'язку плати із сервером (до 10 хв після ввімкнення) і якщо в налаштуваннях сервера задано бота.</div>' +
    '<div id="g_box" style="display:none">' +
    '<div class="cs">Якщо графіки надсилає сервер: підключіть чат, і сервер надсилатиме туди повідомлення.</div>' +
    '<div class="ct" style="margin-top:14px">Особистий чат і група</div>' +
    '<div class="cs">Відкрийте посилання (на телефоні) і натисніть Start. Для групи використайте друге посилання.</div>' +
    '<a class="btn" id="g_p" target="_blank" rel="noopener" href="#">Особистий чат</a>' +
    '<a class="btn" id="g_g" target="_blank" rel="noopener" href="#">Група</a>' +
    '<div class="ct" style="margin-top:18px">Канал</div>' +
    '<div class="cs">1) Додайте бота адміністратором каналу з правами «Публікація повідомлень» і «Видалення повідомлень».<br>' +
    '2) Опублікуйте в каналі повідомлення з цією командою (бот підключить канал і сам видалить допис):</div>' +
    '<div class="cs" id="g_cmd" style="font-weight:700;color:var(--text);word-break:break-all;user-select:all;margin-top:8px"></div>' +
    '<button class="btn" id="g_copy" type="button">Копіювати команду</button>' +
    '<div class="cs" id="g_msg"></div>' +
    '<div class="mgrid" style="margin-top:14px"><div class="mc"><div class="cl">Статус Telegram</div><div class="cv t" id="g_st">—</div></div></div>' +
    '</div></section>' +
    '</div>';

  // ---------------------------------------------------------------- стан
  var C = 2 * Math.PI * 52;
  var store = {};
  var volt = [];
  var durBase = null;
  var lastMsg = 0;
  var connected = false;
  var painted = '';
  var pending = false;
  var cur = '';
  var logs = [];
  var wizard = false;
  var wizardShown = false;

  function $(id) { return document.getElementById(id); }

  function find(suffix) {
    for (var k in store) {
      if (endsWith(k, suffix)) return store[k];
    }
    return null;
  }

  function val(suffix) {
    var e = find(suffix);
    return e ? e.value : undefined;
  }

  function txt(suffix) {
    var v = val(suffix);
    return v === undefined || v === null ? '' : String(v);
  }

  function setText(id, s) {
    var el = $(id);
    if (el.textContent !== s) el.textContent = s;
  }

  function setConn(ok) {
    connected = ok;
    $('dot').className = 'dot ' + (ok ? 'on' : 'off');
  }

  function paintTimeline(map) {
    if (map === painted) return;
    painted = map;
    var rows = ['tl0', 'tl1'];
    for (var r = 0; r < 2; r++) {
      var row = $(rows[r]);
      var cells = row.querySelectorAll ? row.querySelectorAll('i') : [];
      if (!cells.length) {
        for (var i = 0; i < 48; i++) row.appendChild(document.createElement('i'));
        cells = row.querySelectorAll('i');
      }
      for (var j = 0; j < 48; j++) {
        var ch = map.charAt(r * 48 + j) || '3';
        cells[j].className = 's' + (ch >= '0' && ch <= '3' ? ch : '3');
      }
    }
  }

  // ---------------------------------------------------------------- малювання
  function render() {
    pending = false;
    var nowMs = Date.now();
    var power = val('mains_power');
    var arc = $('arc');
    var badge = $('badge');

    if (power === true) {
      badge.className = 'badge on';
      badge.textContent = 'Світло є';
      arc.style.stroke = '#3ccf74';
      arc.style.strokeDasharray = C.toFixed(1) + ' ' + C.toFixed(1);
      setText('ico', '⚡');
      setText('ringsub', '');
      var lr = parseDT(txt('last_restore'));
      if (lr) {
        setText('big', fmtDur((nowMs - lr.getTime()) / 1000));
        setText('cap', 'Світло є вже');
      } else {
        setText('big', '—');
        setText('cap', '');
      }
      var next = txt('next_planned_outage');
      setText('l1', next && next !== '—' ? 'Наступне планове: ' + next : '');
      setText('l2', '');
    } else if (power === false) {
      badge.className = 'badge off';
      badge.textContent = 'Світла немає';
      var dur = durBase ? durBase.sec + (nowMs - durBase.at) / 1000 : 0;
      setText('ico', '🔌');
      setText('big', fmtDur(dur));
      setText('cap', 'Тривалість відключення');
      var exp = txt('expected_restore');
      var left = exp && exp !== '—' ? remainingTo(exp, nowMs) : null;
      var p = 1;
      if (left !== null && left > 0 && dur > 0) p = Math.max(0.03, Math.min(1, dur / (dur + left)));
      arc.style.stroke = '#ef4b55';
      arc.style.strokeDasharray = (C * p).toFixed(1) + ' ' + C.toFixed(1);
      setText('ringsub', left !== null && left > 0 ? Math.round(p * 100) + '%' : '');
      if (exp && exp !== '—') {
        var l1 = 'Очікуємо за розкладом о ' + exp;
        if (left !== null && left > 0) l1 += ' (ще ' + fmtDur(left) + ')';
        if (left !== null && left <= 0) l1 += ': затримується';
        setText('l1', l1);
      } else {
        setText('l1', 'За графіком зараз відключення немає');
      }
      var nx = txt('next_planned_outage');
      setText('l2', nx && nx !== '—' && nx !== 'немає в графіку' ? 'Наступне планове: ' + nx : '');
    } else {
      badge.className = 'badge';
      badge.textContent = 'Немає даних';
      arc.style.stroke = '#8b94a7';
      arc.style.strokeDasharray = '0 ' + C.toFixed(1);
      setText('ico', '⚡');
      setText('big', '—');
      setText('cap', '');
      setText('ringsub', '');
      setText('l1', '');
      setText('l2', '');
    }

    // Графік
    var map = txt('schedule_map');
    if (map.length >= 96) {
      $('tlbox').style.display = '';
      $('tlna').style.display = 'none';
      paintTimeline(map);
      var d = new Date(nowMs);
      var frac = (d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60) / 1440;
      $('now').style.left = (frac * 100).toFixed(2) + '%';
    } else {
      $('tlbox').style.display = 'none';
      $('tlna').style.display = '';
      setText('tlna', txt('outage_region') === 'off' ? 'Графік вимкнено в налаштуваннях' : 'Графік ще не завантажено');
    }

    // Картки
    var cnt = val('outage_count');
    setText('v_count', cnt === undefined ? '—' : String(Math.round(cnt)));
    var v = val('input_voltage');
    var ve = $('v_volt');
    if (typeof v === 'number') {
      ve.innerHTML = v.toFixed(2) + '<small>В</small>';
    } else {
      ve.textContent = '—';
    }
    $('sp').innerHTML = spark(volt, 200, 42);
    setText('v_lo', txt('last_outage') || '—');
    setText('v_lr', txt('last_restore') || '—');
    var w = val('wifi_signal');
    var we = $('v_wifi');
    if (typeof w === 'number') {
      we.innerHTML = Math.round(w) + '<small>дБм</small>';
    } else {
      we.textContent = '—';
    }
    var up = val('uptime');
    setText('v_up', typeof up === 'number' ? fmtDur(up) : '—');
    setText('v_tg', txt('telegram_status') || '—');
    var ds = txt('delete_status');
    setText('v_del', ds ? 'Видалення: ' + ds : '');
    setText('v_sch', txt('schedule_status') || '—');
    setText('v_rem', txt('reminder_status'));
    var lwv = txt('lw_version'), fwv = txt('firmware_version') || '—';
    setText('v_fw', lwv || fwv);
    setText('u_fw', lwv || fwv);
    setText('v_ip', txt('ip_address') || '—');
    var hp = val('heap_free');
    var hb = val('heap_block');
    var lt = val('loop_time');
    setText('v_heap', typeof hp === 'number' ? Math.round(hp / 1024) + ' КБ' : '—');
    setText('v_block', typeof hb === 'number' ? Math.round(hb / 1024) + ' КБ' : '—');
    setText('v_loop', typeof lt === 'number' ? Math.round(lt) + ' мс' : '—');
    setText('t_tgs', txt('telegram_status') || '—');
    var lkp = txt('telegram_link'), lkg = txt('telegram_group_link');
    $('g_none').style.display = lkp ? 'none' : '';
    $('g_box').style.display = lkp ? '' : 'none';
    if (lkp) {
      if ($('g_p').getAttribute('href') !== lkp) $('g_p').setAttribute('href', lkp);
      if (lkg && $('g_g').getAttribute('href') !== lkg) $('g_g').setAttribute('href', lkg);
      var code = lkp.indexOf('start=') >= 0 ? lkp.split('start=')[1] : '';
      setText('g_cmd', code ? '/start ' + code : '');
      setText('g_st', txt('telegram_status') || '—');
    }
    setText('t_dels', ds || '—');
    setText('t_schs', txt('schedule_status') || '—');
    setText('m_status', txt('settings_status') || '—');

    // Перше ввімкнення: пристрій ще не налаштований - одразу показуємо майстер
    if (val('configured') === false && !wizardShown && lastMsg) {
      wizardShown = true;
      openSettings(true);
    }

    // Втрата зв'язку з пристроєм
    if (connected && lastMsg && nowMs - lastMsg > 30000) setConn(false);
  }

  function schedule() {
    if (pending) return;
    pending = true;
    (window.requestAnimationFrame || setTimeout)(render);
  }

  // ---------------------------------------------------------------- мережі Wi-Fi поблизу
  function updateNets() {
    var sel = $('s_wifi_nets');
    if (!sel) return;
    var raw = txt('wifi_networks');
    var seen = {}, list = [];
    String(raw).split('\n').forEach(function (ln) {
      var m = /^(.+): (-?\d+)dB$/.exec(ln.trim());
      if (!m) return;
      var n = m[1], r = parseInt(m[2], 10);
      if (n === 'Light-Watcher-Setup') return;
      if (!seen[n] || seen[n] < r) seen[n] = r;
    });
    for (var k in seen) list.push([k, seen[k]]);
    list.sort(function (a, b) { return b[1] - a[1]; });
    var cur = sel.value;
    var h = '<option value="">' + (list.length ? 'Мережі поблизу: оберіть зі списку' : 'Мережі поблизу: список порожній') + '</option>';
    list.forEach(function (x) {
      var bars = x[1] >= -60 ? '▂▄▆█' : x[1] >= -70 ? '▂▄▆' : x[1] >= -80 ? '▂▄' : '▂';
      h += '<option value="' + x[0].replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;') + '">' +
        x[0].replace(/&/g, '&amp;').replace(/</g, '&lt;') + '  ' + bars + '  ' + x[1] + ' дБ</option>';
    });
    sel.innerHTML = h;
    sel.value = cur;
  }

  function onState(m) {
    var e;
    try {
      e = JSON.parse(m.data);
    } catch (err) {
      return;
    }
    var k = norm(e.name_id || e.id);
    if (!k) return;
    store[k] = e;
    lastMsg = Date.now();
    if (!connected) setConn(true);
    if (endsWith(k, 'input_voltage') && typeof e.value === 'number') {
      volt.push(e.value);
      if (volt.length > 90) volt.shift();
    }
    if (endsWith(k, 'outage_duration')) {
      durBase = { sec: Number(e.value) || 0, at: Date.now() };
    }
    if (endsWith(k, 'wifi_networks')) updateNets();
    schedule();
  }

  // ---------------------------------------------------------------- логи
  function stripAnsi(s) {
    return String(s).replace(/\u001b\[[0-9;]*m/g, '');
  }

  function logClass(line) {
    var m = /\]\[([A-Z])\]/.exec(line);
    return m ? 'l' + m[1] : '';
  }

  function appendLogEl(line) {
    var box = $('log');
    var atBottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
    var d = document.createElement('div');
    d.className = logClass(line);
    d.textContent = line;
    box.appendChild(d);
    while (box.children.length > 400) box.removeChild(box.firstChild);
    if (atBottom) box.scrollTop = box.scrollHeight;
  }

  function addLog(raw) {
    var line = stripAnsi(raw);
    logs.push(line);
    if (logs.length > 400) logs.shift();
    if (cur === 'logs') appendLogEl(line);
  }

  function rebuildLog() {
    var box = $('log');
    box.innerHTML = '';
    for (var i = 0; i < logs.length; i++) appendLogEl(logs[i]);
    box.scrollTop = box.scrollHeight;
  }

  // ---------------------------------------------------------------- вкладки
  function openPanel(name) {
    var open = cur === name ? '' : name;
    var all = ['logs', 'upd', 'diag', 'test', 'tg'];
    for (var i = 0; i < all.length; i++) {
      $('p_' + all[i]).style.display = all[i] === open ? '' : 'none';
      $('b_' + all[i]).className = 'tab' + (all[i] === open ? ' on' : '');
    }
    cur = open;
    if (open === 'logs') rebuildLog();
  }

  // ---------------------------------------------------------------- кнопки ESPHome (REST)
  function pressButton(ids, cb) {
    var i = 0;
    (function next() {
      if (i >= ids.length) { cb(false); return; }
      var x = new XMLHttpRequest();
      x.open('POST', '/button/' + encodeURIComponent(ids[i]) + '/press');
      x.onload = function () {
        if (x.status >= 200 && x.status < 300) { cb(true); } else { i++; next(); }
      };
      x.onerror = function () { cb(false); };
      x.send();
    })();
  }

  function testButton(btnId, ids, okText) {
    var b = $(btnId);
    b.disabled = true;
    setText('t_msg', 'Надсилаю команду…');
    pressButton(ids, function (ok) {
      b.disabled = false;
      setText('t_msg', ok ? okText : 'Не вдалося натиснути кнопку (перевірте з\'єднання або ID кнопки).');
    });
  }

  // ---------------------------------------------------------------- налаштування: вікно
  function buildModal() {
    var h = '<div class="modal" id="modal"><div class="mbox">' +
      '<div class="mh"><h2 id="m_title">Налаштування</h2><button class="mini" id="m_close" type="button">Закрити</button></div>' +
      '<div class="cs">Паролі та токен не показуються: залиште поле порожнім, щоб не змінювати.</div>';
    var last = '';
    for (var i = 0; i < FIELDS.length; i++) {
      var f = FIELDS[i];
      if (f.sect !== last) {
        if (last) h += '</div>';
        h += '<div class="fs"><h3>' + f.sect + '</h3>';
        last = f.sect;
      }
      h += '<label class="fl" for="s_' + f.id + '">' + f.label + '</label>';
      if (f.type === 'select') {
        h += '<select class="fi" id="s_' + f.id + '">';
        for (var o = 0; o < f.opts.length; o++) {
          h += '<option value="' + f.opts[o][0] + '">' + f.opts[o][1] + '</option>';
        }
        if (f.custom) h += '<option value="__custom">Інший…</option>';
        h += '</select>';
        if (f.custom) {
          h += '<input class="fi" id="s_' + f.id + '_c" type="text" placeholder="наприклад kyiv-region або GPV25.1" ' +
            'style="display:none;margin-top:8px" autocomplete="off" autocapitalize="off" spellcheck="false">';
        }
      } else {
        if (f.id === 'wifi_ssid') {
          h += '<select class="fi" id="s_wifi_nets" style="margin-bottom:8px"><option value="">Мережі поблизу: список порожній</option></select>';
        }
        h += '<input class="fi" id="s_' + f.id + '" type="' + (f.sec ? 'password' : 'text') + '" ' +
          'autocomplete="off" autocapitalize="off" spellcheck="false">';
      }
      if (f.note) h += '<div class="fn">' + f.note + '</div>';
    }
    h += '</div>' +
      '<div class="merr" id="m_err"></div><div class="mmsg" id="m_msg"></div>' +
      '<div class="mst">Стан: <span id="m_status">—</span></div>' +
      '<div class="mfoot"><button class="btn" id="m_save" type="button">Зберегти</button>' +
      '<button class="btn warn" id="m_reset" type="button">Скинути до значень зі secrets.yaml</button></div>' +
      '</div></div>';
    return h;
  }

  function esc(t) {
    return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function fillSelect(f, cur) {
    var el = $('s_' + f.id);
    var known = false;
    if (!cur) cur = f.opts[0][0];
    for (var i = 0; i < f.opts.length; i++) {
      if (f.opts[i][0] === cur) known = true;
    }
    if (known) {
      el.value = cur;
      if (f.custom) { $('s_' + f.id + '_c').style.display = 'none'; $('s_' + f.id + '_c').value = ''; }
    } else if (f.custom) {
      el.value = '__custom';
      $('s_' + f.id + '_c').value = cur;
      $('s_' + f.id + '_c').style.display = '';
    } else {
      el.innerHTML += '<option value="' + esc(cur) + '">' + esc(cur) + '</option>';
      el.value = cur;
    }
  }

  function readField(f) {
    var v = String($('s_' + f.id).value || '');
    if (f.type === 'select' && v === '__custom') v = String($('s_' + f.id + '_c').value || '');
    if (!f.sec) v = v.trim();
    if (f.id === 'outage_group') v = v.toUpperCase();
    if (f.id === 'outage_region' && v.indexOf('/') < 0) v = v.toLowerCase();
    return v;
  }

  function openSettings(forceWizard) {
    wizard = forceWizard === true || val('configured') === false;
    setText('m_title', wizard ? 'Перше налаштування' : 'Налаштування');
    setText('m_save', wizard ? 'Зберегти і підключитись' : 'Зберегти');
    for (var i = 0; i < FIELDS.length; i++) {
      var f = FIELDS[i];
      var el = $('s_' + f.id);
      if (f.type === 'select') {
        fillSelect(f, txt(f.id));
      } else {
        el.value = f.sec ? '' : txt(f.id);
      }
      if (f.sec) el.placeholder = wizard ? 'обов\'язково' : '••••••••  (не змінюється)';
    }
    updateNets();
    setText('m_err', '');
    setText('m_msg', wizard
      ? 'Заповніть дані та натисніть «Зберегти і підключитись». Після цього плата підключиться до вашої Wi-Fi: ' +
        'поверніть телефон/ноутбук у домашню мережу й відкрийте http://light-watcher.local'
      : '');
    $('modal').style.display = 'flex';
  }

  function closeSettings() {
    $('modal').style.display = 'none';
  }

  function showErr(t) {
    setText('m_msg', '');
    setText('m_err', t);
  }

  function showMsg(t) {
    setText('m_err', '');
    setText('m_msg', t);
  }

  // POST /text/<id>/set?value=... (з запасним ID на випадок іншої схеми імен)
  function setEntity(id, value, cb) {
    var ename = id;
    for (var q = 0; q < FIELDS.length; q++) {
      if (FIELDS[q].id === id) ename = FIELDS[q].ename;
    }
    var ids = [ename, id];
    var i = 0;
    (function next() {
      var x = new XMLHttpRequest();
      x.open('POST', '/text/' + encodeURIComponent(ids[i]) + '/set?value=' + encodeURIComponent(value));
      x.onload = function () {
        if (x.status >= 200 && x.status < 300) { cb(true); }
        else if (++i < ids.length) { next(); }
        else { cb(false); }
      };
      x.onerror = function () { cb(false); };
      x.send();
    })();
  }

  var BTN = { apply_access: 'Apply Access', apply_wifi: 'Apply WiFi', reset_settings: 'Reset Settings', restart: 'Restart' };

  function press(key, cb) {
    pressButton([BTN[key] || key, key], cb);
  }

  function applyChanges(grp, port) {
    var out = [];
    function access(next) {
      if (!grp.access) { next(); return; }
      press('apply_access', function (ok) {
        out.push(ok ? '✓ Доступ застосовано. Якщо змінили логін/пароль, браузер попросить ввести нові.'
                    : '✗ Не вдалося застосувати доступ (збережено, застосується після перезавантаження).');
        next();
      });
    }
    access(function () {
      if (grp.tg) out.push('✓ Налаштування Telegram діють одразу.');
      if (grp.wpower) out.push('✓ Потужність Wi-Fi застосована одразу.');
      if (grp.sched) out.push('✓ Черга збережена, графік оновлюється.');
      if (grp.wifi) {
        press('apply_wifi', function (ok) {
          var wp = String($('s_web_port').value || '8080').trim() || '8080';
          out.push(ok ? '✓ Плата підключається до нової Wi-Fi (до 40 с) і після успіху сама перезавантажиться. ' +
                        'Поверніть пристрій у домашню Wi-Fi і відкрийте http://light-watcher.local' +
                        (wp === '80' ? '' : ':' + wp) + ' (або знайдіть IP плати в роутері). ' +
                        'Якщо підключення не вдасться, плата знову підніме точку доступу.'
                      : '✗ Не вдалося запустити підключення до Wi-Fi.');
          showMsg(out.join('\n'));
        });
      } else if (port) {
        press('restart', function (ok) {
          var url = location.protocol + '//' + location.hostname + ':' + port + '/';
          out.push(ok ? '✓ Плата перезавантажується. Нова адреса: ' + url + ' (відкриється автоматично)'
                      : '✗ Не вдалося перезавантажити. Натисніть Restart вручну, потім відкрийте ' + url);
          showMsg(out.join('\n'));
          if (ok) setTimeout(function () { location.href = url; }, 15000);
        });
      } else {
        showMsg(out.join('\n'));
      }
    });
  }

  function saveSettings() {
    var errs = [];
    var ch = [];
    for (var i = 0; i < FIELDS.length; i++) {
      var f = FIELDS[i];
      var v = readField(f);
      if (wizard && f.req && v === '') {
        errs.push('Заповніть: ' + f.label);
        continue;
      }
      if (f.sec) {
        if (v === '') continue;
      } else if (v === txt(f.id)) {
        continue;
      }
      var e = f.chk(v);
      if (e) errs.push(e); else ch.push({ f: f, v: v });
    }
    if (errs.length) { showErr(errs.join('\n')); return; }
    if (!ch.length) { showMsg('Змін немає.'); return; }

    var grp = {};
    var port = '';
    var names = [];
    for (var j = 0; j < ch.length; j++) {
      grp[ch[j].f.grp] = true;
      names.push(ch[j].f.label);
      if (ch[j].f.id === 'web_port') port = ch[j].v;
    }
    if (!window.confirm('Буде збережено: ' + names.join(', ') + '.\nПродовжити?')) return;

    showMsg('Зберігаю…');
    var k = 0;
    var failed = [];
    (function next() {
      if (k >= ch.length) {
        if (failed.length) { showErr('Не вдалося зберегти: ' + failed.join(', ') + '.'); return; }
        applyChanges(grp, port);
        return;
      }
      var c = ch[k++];
      setEntity(c.f.id, c.v, function (ok) {
        if (!ok) failed.push(c.f.label);
        next();
      });
    })();
  }

  function resetSettings() {
    if (!window.confirm('Повернути Telegram, графік, логін/паролі та порт до значень зі secrets.yaml? ' +
        'Wi-Fi не змінюється. Плата перезавантажиться.')) return;
    press('reset_settings', function (ok) {
      if (ok) showMsg('✓ Налаштування скинуто, плата перезавантажується. Сторінка оновиться за 20 секунд.');
      else showErr('Не вдалося натиснути кнопку скидання.');
      if (ok) setTimeout(function () { location.reload(); }, 20000);
    });
  }

  // ---------------------------------------------------------------- оновлення прошивки
  function uploadFirmware() {
    var inp = $('fw');
    var f = inp.files && inp.files[0];
    if (!f) { setText('fwmsg', 'Спочатку виберіть файл firmware.ota.bin'); return; }
    if (!window.confirm('Оновити прошивку файлом ' + f.name + '? Плата перезавантажиться.')) return;
    var fd = new FormData();
    fd.append('update', f, f.name);
    var x = new XMLHttpRequest();
    x.open('POST', '/update');
    $('fwgo').disabled = true;
    setText('fwmsg', 'Завантаження…');
    x.upload.onprogress = function (e) {
      if (e.lengthComputable) {
        var pct = Math.round((e.loaded / e.total) * 100);
        $('fwbar').style.width = pct + '%';
        setText('fwmsg', 'Завантаження… ' + pct + '%');
      }
    };
    x.onload = function () {
      $('fwgo').disabled = false;
      if (x.status >= 200 && x.status < 300) {
        $('fwbar').style.width = '100%';
        setText('fwmsg', 'Готово. Плата перезавантажується, сторінка оновиться за 20 секунд…');
        setTimeout(function () { location.reload(); }, 20000);
      } else {
        setText('fwmsg', 'Помилка ' + x.status + ': ' + String(x.responseText || '').slice(0, 150));
      }
    };
    x.onerror = function () {
      $('fwgo').disabled = false;
      setText('fwmsg', 'Помилка з\'єднання. Якщо плата вже перезавантажилась, оновіть сторінку.');
    };
    x.send(fd);
  }

  function start() {
    document.title = 'Light Watcher';
    var st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    document.body.innerHTML = HTML + buildModal();
    setText('host', location.host);
    setConn(false);

    var es = new EventSource('/events');
    es.addEventListener('state', onState);
    es.addEventListener('ping', function () {
      lastMsg = Date.now();
      if (!connected) setConn(true);
    });
    es.addEventListener('log', function (m) { addLog(m.data); });
    es.onopen = function () { setConn(true); };
    es.onerror = function () { setConn(false); };

    $('gear').onclick = openSettings;
    $('m_close').onclick = closeSettings;
    $('m_save').onclick = saveSettings;
    FIELDS.forEach(function (f) {
      if (f.type === 'select' && f.custom) {
        $('s_' + f.id).onchange = function () {
          $('s_' + f.id + '_c').style.display = $('s_' + f.id).value === '__custom' ? '' : 'none';
        };
      }
    });
    $('s_wifi_nets').onchange = function () {
      if (this.value) $('s_wifi_ssid').value = this.value;
    };
    $('m_reset').onclick = resetSettings;
    $('b_logs').onclick = function () { openPanel('logs'); };
    $('b_upd').onclick = function () { openPanel('upd'); };
    $('b_diag').onclick = function () { openPanel('diag'); };
    $('b_test').onclick = function () { openPanel('test'); };
    $('b_tg').onclick = function () { openPanel('tg'); };
    $('g_copy').onclick = function () {
      var t = $('g_cmd').textContent;
      try { navigator.clipboard.writeText(t); setText('g_msg', 'Скопійовано'); } catch (e) {
        var r = document.createRange(); r.selectNodeContents($('g_cmd')); var s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
        setText('g_msg', 'Команду виділено: натисніть Копіювати у меню');
      }
    };
    $('logclear').onclick = function () { logs = []; $('log').innerHTML = ''; };
    $('fwgo').onclick = uploadFirmware;
    $('t_tg').onclick = function () {
      testButton('t_tg', ['Test Telegram', 'test_telegram'],
        'Команду надіслано: тестове повідомлення має прийти в Telegram. Результат нижче.');
    };
    $('t_sch').onclick = function () {
      testButton('t_sch', ['Test Schedule', 'test_schedule'],
        'Команду надіслано: плата оновить графік і надішле в Telegram повідомлення зі зразком (з картинкою). Результат нижче.');
    };
    $('t_daily').onclick = function () {
      testButton('t_daily', ['Test Daily', 'test_daily'],
        'Команду надіслано: плата надішле в Telegram щоденне повідомлення (як о 00:05) з обраною картинкою. Результат нижче.');
    };
    $('t_del').onclick = function () {
      testButton('t_del', ['Test Auto-Delete', 'test_auto_delete'],
        'Команду надіслано: повідомлення зникне приблизно через 1 хвилину. Результат нижче.');
    };

    render();
    setInterval(render, 1000);
  }

  start();
})();