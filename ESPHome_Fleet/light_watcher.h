#pragma once
// Допоміжні функції для light-watcher.yaml (покладіть файл поруч з YAML)
#include <string>
#include <ctime>
#include <cstdint>
#ifdef ESP_PLATFORM
#include "esp_heap_caps.h"
#include "esp_system.h"
#include "esp_wifi.h"
#endif

// Мінімальний "розумний" Unix-час: раніше цього значення годинник вважаємо не синхронізованим
#define LW_MIN_VALID_TS 1700000000

// Поточний Unix-час або 0, якщо годинник ще не синхронізовано (NTP)
inline uint32_t lw_now() {
  time_t n = ::time(nullptr);
  return n > LW_MIN_VALID_TS ? (uint32_t) n : 0;
}

inline bool lw_time_valid() { return lw_now() != 0; }

// Тривалість у форматі "1 д. 2 год. 3 хв. 4 сек."
inline std::string lw_duration(uint32_t s) {
  uint32_t d = s / 86400;
  uint32_t h = (s % 86400) / 3600;
  uint32_t m = (s % 3600) / 60;
  uint32_t sec = s % 60;
  std::string r;
  if (d) r += std::to_string(d) + " д. ";
  if (h || d) r += std::to_string(h) + " год. ";
  if (m || h || d) r += std::to_string(m) + " хв. ";
  r += std::to_string(sec) + " сек.";
  return r;
}

// Дата і час у форматі "дд.мм.рррр чч:хх:сс" за місцевим часовим поясом
inline std::string lw_time(uint32_t ts) {
  if (ts == 0) return "—";
  if (ts < LW_MIN_VALID_TS) return "час не синхронізовано";
  time_t t = (time_t) ts;
  struct tm tm_info;
  localtime_r(&t, &tm_info);
  char buf[24];
  strftime(buf, sizeof(buf), "%d.%m.%Y %H:%M:%S", &tm_info);
  return std::string(buf);
}

// Поточний час для повідомлень (або "час не синхронізовано")
inline std::string lw_time_now() {
  uint32_t n = lw_now();
  return n ? lw_time(n) : std::string("час не синхронізовано");
}

// Тривалість між двома мітками часу або "невідомо"
inline std::string lw_duration_between(uint32_t from, uint32_t to) {
  if (from == 0 || to == 0 || to < from) return "невідомо";
  return lw_duration(to - from);
}

// ===========================================================================
// Графік відключень (дані з https://github.com/Baskerville42/outage-data-ua)
// Формат: fact.data["<Unix-час півночі>"]["GPV3.2"]["1".."24"] = yes/no/first/second/maybe/mfirst/msecond
// Година N = проміжок (N-1):00 - N:00. Кожна доба розкладається на 48 півгодин.
// ===========================================================================
#include <vector>
#include <algorithm>
#include <cstdlib>
#include <cstdio>

struct LwDaySchedule {
  uint32_t ts = 0;    // Unix-час півночі цієї доби (за Києвом)
  uint8_t slot[48];   // 0 = світло є, 1 = немає за графіком, 2 = можливо
  LwDaySchedule() {
    for (int i = 0; i < 48; i++) slot[i] = 0;
  }
};

struct LwSchedule {
  std::vector<LwDaySchedule> days;
  uint32_t fetched_at = 0;  // Unix-час останнього успішного оновлення (0 = ще не було)
  bool ok() const { return !days.empty(); }
};

inline LwSchedule lw_schedule;
// Текст оголошення оператора ("Шановні клієнти!", екстрені відключення) з останнього завантаженого файлу; "" - немає
inline std::string lw_attention;

// Розкладає статус години на дві половини
// swap=true: джерело з протилежним значенням "first"/"second" (перша/друга половина години)
inline void lw_apply_status(LwDaySchedule &d, int hour, const std::string &st_in, bool swap = false) {
  if (hour < 1 || hour > 24) return;
  int a = (hour - 1) * 2;
  uint8_t s1 = 0, s2 = 0;
  std::string st = st_in;
  if (swap) {
    if (st == "first") st = "second";
    else if (st == "second") st = "first";
    else if (st == "mfirst") st = "msecond";
    else if (st == "msecond") st = "mfirst";
  }
  if (st == "no") {
    s1 = s2 = 1;
  } else if (st == "first") {
    s1 = 1;
  } else if (st == "second") {
    s2 = 1;
  } else if (st == "maybe") {
    s1 = s2 = 2;
  } else if (st == "mfirst") {
    s1 = 2;
  } else if (st == "msecond") {
    s2 = 2;
  }
  d.slot[a] = s1;
  d.slot[a + 1] = s2;
}

// Легкий розбір JSON без бібліотек: читаємо тільки fact.data[<доба>][<група>] і зупиняємось на "preset".
// Працює і з обрізаним файлом (нам потрібен лише початок).
inline std::vector<LwDaySchedule> lw_parse_days(const std::string &s, const std::string &group, bool swap = false) {
  std::vector<LwDaySchedule> days;
  std::vector<std::string> path;  // ключі відкритих об'єктів: ["", "fact", "data", <ts>, <група>]
  std::string key;
  bool have_key = false, after_colon = false;
  size_t n = s.size();
  for (size_t i = 0; i < n; i++) {
    char c = s[i];
    if (c == '"') {
      size_t j = i + 1;
      while (j < n && s[j] != '"') j += (s[j] == '\\' && j + 1 < n) ? 2 : 1;  // пропускаємо екрановані лапки \"
      if (j >= n) break;  // обрізаний JSON
      std::string str = s.substr(i + 1, j - i - 1);
      i = j;
      if (!after_colon) {
        key = str;
        have_key = true;
      } else {
        if (path.size() == 5 && path[1] == "fact" && path[2] == "data" && path[4] == group) {
          uint32_t ts = (uint32_t) strtoul(path[3].c_str(), nullptr, 10);
          int hour = atoi(key.c_str());
          int idx = -1;
          for (size_t k = 0; k < days.size(); k++) {
            if (days[k].ts == ts) idx = (int) k;
          }
          if (idx < 0) {
            days.emplace_back();
            days.back().ts = ts;
            idx = (int) days.size() - 1;
          }
          lw_apply_status(days[idx], hour, str, swap);
        }
        after_colon = false;
        have_key = false;
      }
    } else if (c == ':') {
      after_colon = true;
    } else if (c == '{') {
      std::string k = have_key ? key : std::string("");
      if (path.size() == 1 && k == "preset") break;  // далі тільки тижневий шаблон
      path.push_back(k);
      have_key = false;
      after_colon = false;
    } else if (c == '}') {
      if (!path.empty()) path.pop_back();
      have_key = false;
      after_colon = false;
    } else if (c == ',') {
      have_key = false;
      after_colon = false;
    }
  }
  std::sort(days.begin(), days.end(), [](const LwDaySchedule &a, const LwDaySchedule &b) { return a.ts < b.ts; });
  return days;
}

// ---------------------------------------------------------------------------
// Джерела даних. Значення "регіон":
//   "kyiv-region"          - github.com/Baskerville42/outage-data-ua (ДТЕК: kyiv, kyiv-region, dnipro, odesa)
//   "oe/Zhytomyroblenergo" - github.com/yaroslav2901/OE_OUTAGE_DATA (обленерго інших областей)
//   "vn/Vinnytsiaoblenerho"- github.com/vn-progr/gpv-voe-vinnytsia (Вінниччина)
// Усі ці репозиторії віддають однаковий JSON (fact.data[доба][GPVx.y][година]).
// ---------------------------------------------------------------------------
struct LwSource {
  std::string url;           // адреса JSON
  std::string image_base;    // каталог із картинками (з кінцевим "/")
  std::string image_suffix;  // закінчення назви файлу картинки перед ".png"
  bool swap_halves = false;  // true - значення first/second у джерелі поміняні місцями
};

// Залишаємо лише безпечні символи в назві файлу (захист від спецсимволів в адресі)
inline std::string lw_safe_name(const std::string &s) {
  std::string r;
  for (size_t i = 0; i < s.size(); i++) {
    char c = s[i];
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_') r += c;
  }
  return r;
}

// Єдине сховище даних: сховище, яке кожні 10 хвилин імпортує всі регіони в однаковому форматі (data/<код>.json).
// Щоб використовувати інше сховище, змініть лише цей рядок.
#define LW_DATA_BASE "https://raw.githubusercontent.com/AlexSoft132/outage-data/main/"

struct LwRegionImg {
  const char *id;        // код регіону у сховищі (data/<код>.json)
  const char *img_base;  // каталог із картинками (з кінцевим "/"); "" - картинок немає
  bool emergency_only;   // true - у джерела є лише картинки "-emergency" (на сьогодні і завтра)
};

#define LW_DTEK_IMG "https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/images/"
#define LW_OE_IMG "https://raw.githubusercontent.com/yaroslav2901/OE_OUTAGE_DATA/main/images/"
inline const LwRegionImg *lw_region_table(size_t &n) {
  static const LwRegionImg t[] = {
    {"kyiv", LW_DTEK_IMG "kyiv/", false},
    {"kyiv-region", LW_DTEK_IMG "kyiv-region/", false},
    {"dnipro", LW_DTEK_IMG "dnipro/", false},
    {"odesa", LW_DTEK_IMG "odesa/", false},
    {"vinnytsia", "https://raw.githubusercontent.com/vn-progr/gpv-voe-vinnytsia/main/images/Vinnytsiaoblenerho/", true},
    {"zhytomyr", LW_OE_IMG "Zhytomyroblenergo/", true},
    {"zaporizhzhia", LW_OE_IMG "Zaporizhzhiaoblenergo/", true},
    {"lviv", LW_OE_IMG "Lvivoblenerho/", true},
    {"ivano-frankivsk", LW_OE_IMG "Prykarpattiaoblenerho/", true},
    {"ternopil", LW_OE_IMG "Ternopiloblenerho/", true},
    {"zakarpattia", LW_OE_IMG "Zakarpattiaoblenerho/", true},
    {"khmelnytskyi", LW_OE_IMG "Khmelnytskoblenerho/", true},
    {"chernihiv", LW_OE_IMG "Chernihivoblenergo/", true},
    {"cherkasy", LW_OE_IMG "Cherkasyoblenergo/", true},
    {"poltava", LW_OE_IMG "Poltavaoblenergo/", true},
    {"kharkiv", LW_OE_IMG "Kharkivoblenerho/", true},
    {"rivne", LW_OE_IMG "Rivneoblenergo/", true},
    {"dnipro-cek", "", false},
  };
  n = sizeof(t) / sizeof(t[0]);
  return t;
}

// Значення "регіон": код зі сховища (kyiv-region, lviv, ...). Старі значення теж працюють:
//   "oe/<файл>" - github.com/yaroslav2901/OE_OUTAGE_DATA, "vn/<файл>" - github.com/vn-progr/gpv-voe-vinnytsia
// Для кодів, яких немає в таблиці, беремо data/<код>.json зі сховища без картинок.
inline LwSource lw_source(const std::string &region) {
  LwSource s;
  if (region.rfind("oe/", 0) == 0) {
    std::string n = lw_safe_name(region.substr(3));
    const std::string repo = "https://raw.githubusercontent.com/yaroslav2901/OE_OUTAGE_DATA/main/";
    s.url = repo + "data/" + n + ".json";
    s.image_base = repo + "images/" + n + "/";
    s.image_suffix = "-emergency";
  } else if (region.rfind("vn/", 0) == 0) {
    std::string n = lw_safe_name(region.substr(3));
    const std::string repo = "https://raw.githubusercontent.com/vn-progr/gpv-voe-vinnytsia/main/";
    s.url = repo + "data/" + n + ".json";
    s.image_base = repo + "images/" + n + "/";
    s.image_suffix = "-emergency";  // картинки на 2 доби мають закінчення -emergency
    s.swap_halves = true;           // у цього джерела first/second протилежні до ДТЕК (у сховищі форку це вже враховано)
  } else {
    std::string n = lw_safe_name(region);
    s.url = std::string(LW_DATA_BASE) + "data/" + n + ".json";
    size_t cnt = 0;
    const LwRegionImg *t = lw_region_table(cnt);
    for (size_t i = 0; i < cnt; i++) {
      if (n == t[i].id) {
        s.image_base = t[i].img_base;
        if (t[i].emergency_only) s.image_suffix = "-emergency";
      }
    }
  }
  return s;
}

// Розкодовує JSON-рядок, що починається одразу після відкривальних лапок (\n, \", \\, \uXXXX). Повертає позицію після лапок.
inline size_t lw_json_string(const std::string &s, size_t i, std::string &out) {
  out.clear();
  while (i < s.size() && s[i] != '"') {
    char c = s[i++];
    if (c != '\\' || i >= s.size()) { out += c; continue; }
    char e = s[i++];
    if (e == 'n') out += '\n';
    else if (e == 'u' && i + 4 <= s.size()) {
      unsigned cp = (unsigned) strtoul(s.substr(i, 4).c_str(), nullptr, 16);
      i += 4;
      if (cp < 0x80) out += (char) cp;
      else if (cp < 0x800) { out += (char) (0xC0 | (cp >> 6)); out += (char) (0x80 | (cp & 0x3F)); }
      else { out += (char) (0xE0 | (cp >> 12)); out += (char) (0x80 | ((cp >> 6) & 0x3F)); out += (char) (0x80 | (cp & 0x3F)); }
    } else out += e;
  }
  return i < s.size() ? i + 1 : i;
}

// Шукає оголошення оператора до блоку "fact": {"attention":{"text":"..."}} або {"emergency":{"active":true,"summary":"..."}}.
// Імпортер кладе ці поля на початок файлу, щоб вони потрапляли в перші 32 КБ відповіді.
inline std::string lw_parse_attention(const std::string &body) {
  size_t fact = body.find("\"fact\"");
  std::string head = fact == std::string::npos ? body : body.substr(0, fact);
  std::string out;
  size_t p = head.find("\"attention\"");
  if (p != std::string::npos) {
    size_t t = head.find("\"text\"", p);
    if (t != std::string::npos) {
      size_t q = head.find('"', head.find(':', t) + 1);
      if (q != std::string::npos) lw_json_string(head, q + 1, out);
    }
    return out;
  }
  p = head.find("\"emergency\"");
  if (p != std::string::npos && head.find("\"active\":true", p) != std::string::npos) {
    size_t t = head.find("\"text\"", p);
    if (t != std::string::npos) {
      size_t q = head.find('"', head.find(':', t) + 1);
      if (q != std::string::npos) lw_json_string(head, q + 1, out);
    }
  }
  return out;
}

// Розбирає відповідь і зберігає графік у пам'яті. false - групу не знайдено.
inline bool lw_parse_schedule(const std::string &body, const std::string &group, const std::string &region = "") {
  std::vector<LwDaySchedule> d = lw_parse_days(body, group, lw_source(region).swap_halves);
  if (d.empty()) return false;
  lw_schedule.days = d;
  lw_schedule.fetched_at = lw_now();
  lw_attention = lw_parse_attention(body);
  return true;
}

// Поточний півгодинний слот (0..47) і Unix-час сьогоднішньої півночі
inline int lw_cur_slot(uint32_t now, uint32_t &midnight) {
  time_t t = (time_t) now;
  struct tm tm_info;
  localtime_r(&t, &tm_info);
  midnight = now - (uint32_t) (tm_info.tm_hour * 3600 + tm_info.tm_min * 60 + tm_info.tm_sec);
  return tm_info.tm_hour * 2 + (tm_info.tm_min >= 30 ? 1 : 0);
}

// Збирає 96 слотів: сьогодні (0..47) + завтра (48..95). 3 = невідомо. Повертає true, якщо є графік на сьогодні.
inline bool lw_build_timeline(const LwSchedule &sc, uint32_t midnight, uint8_t tl[96]) {
  for (int i = 0; i < 96; i++) tl[i] = 3;
  bool today = false;
  for (size_t k = 0; k < sc.days.size(); k++) {
    const LwDaySchedule &d = sc.days[k];
    int64_t diff = (int64_t) d.ts - (int64_t) midnight;
    int off = -1;
    if (diff > -6 * 3600 && diff < 6 * 3600) off = 0;
    else if (diff > 18 * 3600 && diff < 30 * 3600) off = 48;
    if (off < 0) continue;
    if (off == 0) today = true;
    for (int i = 0; i < 48; i++) tl[off + i] = d.slot[i];
  }
  return today;
}

// Час початку/кінця слота: "16:30". Індекс 96 = "00:00".
inline std::string lw_slot_time(int idx) {
  char b[8];
  snprintf(b, sizeof(b), "%02d:%02d", (idx / 2) % 24, (idx % 2) * 30);
  return std::string(b);
}

// true, якщо є графік на сьогодні
inline bool lw_schedule_ready(uint32_t now) {
  if (now == 0 || !lw_schedule.ok()) return false;
  uint32_t mid;
  lw_cur_slot(now, mid);
  uint8_t tl[96];
  return lw_build_timeline(lw_schedule, mid, tl);
}

// Наступне планове відключення, що ПОЧИНАЄТЬСЯ після поточного слота: "16:30 - 23:00" або "завтра 02:00 - 05:30".
// "" - немає даних; "немає в графіку" - відключень у відомому графіку немає.
inline std::string lw_next_outage(uint32_t now) {
  if (now == 0 || !lw_schedule.ok()) return "";
  uint32_t mid;
  int cur = lw_cur_slot(now, mid);
  uint8_t tl[96];
  if (!lw_build_timeline(lw_schedule, mid, tl)) return "";
  int i = cur;
  while (i < 96 && tl[i] == 1) i++;  // пропускаємо відключення, яке йде зараз
  while (i < 96 && tl[i] != 1) i++;
  if (i >= 96) return "немає в графіку";
  int e = i;
  while (e < 96 && tl[e] == 1) e++;
  std::string r = (i >= 48) ? "завтра " : "";
  r += lw_slot_time(i) + " - " + lw_slot_time(e);
  return r;
}

// Коли за графіком має з'явитись світло, якщо зараз (або майже зараз) відключення за графіком: "23:00" / "02:00 (завтра)".
// "" - за графіком зараз відключення немає або немає даних.
inline std::string lw_expected_restore(uint32_t now) {
  if (now == 0 || !lw_schedule.ok()) return "";
  uint32_t mid;
  int cur = lw_cur_slot(now, mid);
  uint8_t tl[96];
  if (!lw_build_timeline(lw_schedule, mid, tl)) return "";
  int i = cur;
  // Світло могли вимкнути трохи раніше за графік - враховуємо наступний слот
  if (tl[i] != 1 && i + 1 < 96 && tl[i + 1] == 1) i = i + 1;
  if (tl[i] != 1) return "";
  int e = i;
  while (e < 96 && tl[e] == 1) e++;
  std::string r = lw_slot_time(e);
  if (e > 48) r += " (завтра)";
  return r;
}

// ===========================================================================
// Нагадування за N хвилин до початку/кінця планового відключення
// ===========================================================================

// Unix-час початку слота idx (0..96) відносно сьогоднішньої доби.
// Рахуємо від місцевої півночі, знайденої через localtime_r (як і весь інший код): на ESP-IDF mktime()
// може ігнорувати часовий пояс і давати зсув на 2 години. (У ніч переходу на літній/зимовий час похибка до 1 год.)
inline uint32_t lw_slot_ts(uint32_t now, int idx) {
  uint32_t mid;
  lw_cur_slot(now, mid);
  return mid + (uint32_t) idx * 1800;
}

// Unix-час початку найближчого планового відключення (після поточного слота). 0 - немає даних/відключень.
inline uint32_t lw_next_outage_start_ts(uint32_t now) {
  if (now == 0 || !lw_schedule.ok()) return 0;
  uint32_t mid;
  int cur = lw_cur_slot(now, mid);
  uint8_t tl[96];
  if (!lw_build_timeline(lw_schedule, mid, tl)) return 0;
  int i = cur;
  while (i < 96 && tl[i] == 1) i++;
  while (i < 96 && tl[i] != 1) i++;
  if (i >= 96) return 0;
  return lw_slot_ts(now, i);
}

// Unix-час кінця планового відключення, яке йде зараз (або починається у наступному слоті). 0 - за графіком відключення немає.
inline uint32_t lw_restore_ts(uint32_t now) {
  if (now == 0 || !lw_schedule.ok()) return 0;
  uint32_t mid;
  int cur = lw_cur_slot(now, mid);
  uint8_t tl[96];
  if (!lw_build_timeline(lw_schedule, mid, tl)) return 0;
  int i = cur;
  if (tl[i] != 1 && i + 1 < 96 && tl[i + 1] == 1) i = i + 1;
  if (tl[i] != 1) return 0;
  int e = i;
  while (e < 96 && tl[e] == 1) e++;
  return lw_slot_ts(now, e);
}

// Дістає message_id з відповіді Telegram sendMessage: {"ok":true,"result":{"message_id":123,...
inline int lw_parse_message_id(const std::string &body) {
  size_t p = body.find("\"message_id\"");
  if (p == std::string::npos) return 0;
  p = body.find(':', p);
  if (p == std::string::npos) return 0;
  return atoi(body.c_str() + p + 1);
}

// Останні 4 символи ідентифікатора чату для діагностики (повний ID у статусах не показуємо)
inline std::string lw_tail(const std::string &s) {
  if (s.size() <= 4) return s;
  return "…" + s.substr(s.size() - 4);
}

// Карта графіка для веб-сторінки: 96 символів (сьогодні 48 + завтра 48) по півгодини.
// 0 = світло є, 1 = відключення за графіком, 2 = можливе відключення, 3 = невідомо. "" - немає даних.
inline std::string lw_timeline_string(uint32_t now) {
  if (now == 0 || !lw_schedule.ok()) return "";
  uint32_t mid;
  lw_cur_slot(now, mid);
  uint8_t tl[96];
  if (!lw_build_timeline(lw_schedule, mid, tl)) return "";
  std::string r;
  r.reserve(96);
  for (int i = 0; i < 96; i++) r += (char) ('0' + tl[i]);
  return r;
}

// Дозволені порти веб-сторінки: 80 або 1024-65535, крім портів API (6053) та OTA (3232)
inline bool lw_port_ok(int p) {
  return p == 80 || (p >= 1024 && p <= 65535 && p != 6053 && p != 3232);
}

// ===========================================================================
// Повідомлення про зміну графіка (перевірка кожні 5 хв, відправка лише при змінах)
// ===========================================================================

// Хеш доби (48 слотів): змінюється, якщо змінився будь-який слот
inline uint32_t lw_hash_day(const LwDaySchedule &d) {
  uint32_t h = 2166136261u;
  for (int i = 0; i < 48; i++) {
    h ^= (uint32_t) (d.slot[i] + 1);
    h *= 16777619u;
  }
  return h;
}

inline std::string lw_weekday_ua(int wday) {
  static const char *names[] = {"Неділя", "Понеділок", "Вівторок", "Середа", "Четвер", "П'ятниця", "Субота"};
  return std::string(names[((wday % 7) + 7) % 7]);
}

// "20.11.2026" і день тижня для мітки півночі (беремо середину доби, щоб не залежати від зсуву)
inline std::string lw_date_ua(uint32_t midnight_ts, std::string &weekday) {
  time_t t = (time_t) (midnight_ts + 6 * 3600);
  struct tm tm_info;
  localtime_r(&t, &tm_info);
  char b[40];
  snprintf(b, sizeof(b), "%02d.%02d.%04d", tm_info.tm_mday, tm_info.tm_mon + 1, tm_info.tm_year + 1900);
  weekday = lw_weekday_ua(tm_info.tm_wday);
  return std::string(b);
}

// "~4 год", "~2.5 год", "~30 хв"
inline std::string lw_duration_approx(int minutes) {
  if (minutes < 60) return "~" + std::to_string(minutes) + " хв";
  if (minutes % 60 == 0) return "~" + std::to_string(minutes / 60) + " год";
  char b[16];
  snprintf(b, sizeof(b), "%.1f", minutes / 60.0);
  return "~" + std::string(b) + " год";
}

// Кінець інтервалу: індекс 48 = "24:00"
inline std::string lw_end_time(int idx) {
  if (idx == 48) return "24:00";
  return lw_slot_time(idx);
}

// "GPV3.2" -> "3.2"
inline std::string lw_group_label(const std::string &g) {
  return g.rfind("GPV", 0) == 0 ? g.substr(3) : g;
}

// Закреслені години за добу: масив st (17 байт): st[0] - кількість, далі пари (початок, кінець) у слотах по 30 хв.
// Накопичується протягом доби: усе, що було в раніше опублікованих графіках цієї доби і зникло з нового.
inline void lw_struck_add(uint8_t *st, int s, int e) {
  int n = st[0] > 8 ? 8 : st[0];
  for (int i = 0; i < n; i++) if (st[1 + 2 * i] == s && st[2 + 2 * i] == e) return;
  if (n == 8) { for (int i = 1; i < 8; i++) { st[1 + 2 * (i - 1)] = st[1 + 2 * i]; st[2 + 2 * (i - 1)] = st[2 + 2 * i]; } n = 7; }
  st[1 + 2 * n] = (uint8_t) s;
  st[2 + 2 * n] = (uint8_t) e;
  st[0] = (uint8_t) (n + 1);
}
inline void lw_struck_remove(uint8_t *st, int s, int e) {
  int n = st[0] > 8 ? 8 : st[0], w = 0;
  for (int i = 0; i < n; i++) {
    if (st[1 + 2 * i] == s && st[2 + 2 * i] == e) continue;
    st[1 + 2 * w] = st[1 + 2 * i];
    st[2 + 2 * w] = st[2 + 2 * i];
    w++;
  }
  st[0] = (uint8_t) w;
}

// Текст повідомлення: заголовок + інтервали відключень доби
// combined=true: повідомлення з двома секціями (сьогодні + завтра), заголовок "Оновлено графік відключень на ..."
// struck: закреслені години цієї доби (див. lw_struck_add): виводяться списком над новим графіком на весь день.
inline std::string lw_day_message(const LwDaySchedule &d, bool is_today, const std::string &group, bool combined = false,
                                  const uint8_t *struck = nullptr) {
  std::string wd;
  std::string date = lw_date_ua(d.ts, wd);
  std::string r = std::string("🗓 <b><i>Оновлено графік ") + (combined ? "відключень " : "") + "на " +
                  (is_today ? "сьогодні" : "завтра") + ", " + date + " (" + wd + "), для черги " + lw_group_label(group) +
                  ":</i></b>\n\n";
  std::vector<std::pair<int, int>> nw, od;
  for (int i = 0; i < 48;) {
    if (d.slot[i] == 1) { int s = i; while (i < 48 && d.slot[i] == 1) i++; nw.push_back({s, i}); } else i++;
  }
  if (struck) {
    int n = struck[0] > 8 ? 8 : struck[0];
    for (int i = 0; i < n; i++) {
      int s = struck[1 + 2 * i], e = struck[2 + 2 * i];
      if (s >= 0 && e <= 48 && s < e) od.push_back({s, e});
    }
    for (size_t x = 1; x < od.size(); x++) {   // за часом початку, потім кінця
      std::pair<int, int> v = od[x];
      size_t y = x;
      while (y > 0 && (od[y - 1].first > v.first || (od[y - 1].first == v.first && od[y - 1].second > v.second))) { od[y] = od[y - 1]; y--; }
      od[y] = v;
    }
  }
  for (size_t x = 0; x < od.size(); x++)
    r += "<s>🕐 " + lw_slot_time(od[x].first) + " - " + lw_end_time(od[x].second) + " (" +
         lw_duration_approx((od[x].second - od[x].first) * 30) + ")</s>\n";
  if (!od.empty() && !nw.empty()) r += "\n";
  for (size_t x = 0; x < nw.size(); x++)
    r += "🕐 " + lw_slot_time(nw[x].first) + " - " + lw_end_time(nw[x].second) + " (" +
         lw_duration_approx((nw[x].second - nw[x].first) * 30) + ")\n";
  if (nw.empty()) r += "💡 Відключень не заплановано\n";
  return r;
}

// Посилання на картинку графіка у репозиторії-джерелі (для попереднього перегляду над текстом)
// image_mode: "weekly" - картинка з графіком можливих відключень на тиждень (gpv-3-2.png),
//             "days"   - звичайна на сьогодні і завтра (gpv-3-2-emergency.png), "none" - без картинки.
// Для Вінниці (суфікс -emergency у джерела) завжди картинка на сьогодні і завтра.
// Картинки змін (червоне - додано, зелене - скасовано) лежать у гілці images сховища даних: <регіон>/gpv-<N>-<M>.png
#define LW_CHANGE_IMG_BASE "https://raw.githubusercontent.com/AlexSoft132/outage-data/images/"

// image_mode: "weekly" - звичайна картинка, "days" - на сьогодні і завтра (-emergency), "none" - без картинки,
//             "changes" - при зміні графіка кольорова картинка змін, в інших повідомленнях звичайна.
// for_change=true: картинка для повідомлення про зміну графіка.
inline std::string lw_image_url(const std::string &region, const std::string &group, uint32_t cache_bust,
                                const std::string &image_mode = "weekly", bool for_change = false) {
  if (image_mode == "none") return "";
  if (region.empty() || region == "off" || group.size() < 6 || group.rfind("GPV", 0) != 0) return "";
  size_t dot = group.find('.', 3);
  if (dot == std::string::npos || dot == 3 || dot + 1 >= group.size()) return "";
  LwSource src = lw_source(region);
  if (image_mode == "changes" && for_change && region.find('/') == std::string::npos) {
    return std::string(LW_CHANGE_IMG_BASE) + lw_safe_name(region) + "/gpv-" + group.substr(3, dot - 3) + "-" +
           group.substr(dot + 1) + ".png?v=" + std::to_string(cache_bust);
  }
  if (src.image_base.empty()) return "";
  std::string suffix = src.image_suffix;
  if (suffix.empty() && image_mode == "days") suffix = "-emergency";
  std::string g = "gpv-" + group.substr(3, dot - 3) + "-" + group.substr(dot + 1);
  return src.image_base + g + suffix + ".png?v=" + std::to_string(cache_bust);
}

// Повідомлення може починатися з "@@IMG:<url>\n": виділяємо посилання на картинку і сам текст
// Повідомлення про графік починається з "@@SCH\n": надсилаючи нове, попереднє таке саме видаляємо з чату
#define LW_SCH_MARK "@@SCH\n"
inline bool lw_is_sched(const std::string &full) { return full.rfind(LW_SCH_MARK, 0) == 0; }

// Оголошення оператора (для видалення попереднього такого самого)
inline bool lw_is_att(const std::string &full) { return full.rfind("\xE2\x9A\xA0\xEF\xB8\x8F <b>", 0) == 0 && full.find("</b>") != std::string::npos && full.find("\n\n") != std::string::npos; }
// Ключ оголошення: увесь текст разом з датами (без урахування регістру ASCII і пробілів): інша дата - інше оголошення
inline uint32_t lw_att_key(const std::string &full) {
  size_t p = full.find("\n\n");
  uint32_t x = 2166136261u;
  for (size_t i = (p == std::string::npos ? 0 : p + 2); i < full.size(); i++) {
    unsigned char c = (unsigned char) full[i];
    if (c == ' ' || c == '\n' || c == '\r' || c == '\t') continue;
    if (c >= 'A' && c <= 'Z') c += 32;
    x ^= c; x *= 16777619u;
  }
  return x < 3 ? x + 3 : x;
}

inline void lw_split_img(const std::string &full0, std::string &img, std::string &text) {
  img.clear();
  std::string full = lw_is_sched(full0) ? full0.substr(6) : full0;
  text = full;
  if (full.rfind("@@IMG:", 0) == 0) {
    size_t nl = full.find('\n');
    if (nl != std::string::npos) {
      img = full.substr(6, nl - 6);
      text = full.substr(nl + 1);
    }
  }
}

// Складає повідомлення про графік: якщо є обидві доби - дві секції, інакше одна. Перед текстом - "@@IMG:<url>" (картинка).
inline std::string lw_compose_message(const LwDaySchedule *d0, const LwDaySchedule *d1, const std::string &group,
                                      const std::string &region, const std::string &image_mode = "weekly",
                                      bool for_change = false, const uint8_t *st0 = nullptr,
                                      const uint8_t *st1 = nullptr) {
  std::string m;
  if (d0 && d1) {
    m = lw_day_message(*d0, true, group, true, st0) + "\n" + lw_day_message(*d1, false, group, true, st1);
  } else if (d0) {
    m = lw_day_message(*d0, true, group, true, st0);
  } else if (d1) {
    m = lw_day_message(*d1, false, group, true, st1);
  } else {
    return "";
  }
  std::string img = lw_image_url(region, group, lw_schedule.fetched_at, image_mode, for_change);
  if (!img.empty()) m = "@@IMG:" + img + "\n" + m;
  return m;
}

// Щоденне повідомлення після півночі (00:05): актуальний графік лише на сьогодні, з картинкою. "" - графіка немає.
inline std::string lw_daily_message(uint32_t now, const std::string &group, const std::string &region,
                                    const std::string &image_mode = "weekly", bool replace = true) {
  if (now == 0 || !lw_schedule.ok()) return "";
  uint32_t mid;
  lw_cur_slot(now, mid);
  const LwDaySchedule *today = nullptr;
  for (size_t i = 0; i < lw_schedule.days.size(); i++) {
    int64_t diff = (int64_t) lw_schedule.days[i].ts - (int64_t) mid;
    if (diff > -6 * 3600 && diff < 6 * 3600) today = &lw_schedule.days[i];
  }
  if (!today) return "";
  std::string dm = lw_compose_message(today, nullptr, group, region, image_mode);
  return (dm.empty() || !replace) ? dm : std::string(LW_SCH_MARK) + dm;
}

// Тестове повідомлення (кнопка "Test Schedule"): поточний графік у тому ж форматі, що й при зміні. "" - графіка немає.
inline std::string lw_schedule_test_message(uint32_t now, const std::string &group, const std::string &region,
                                            const std::string &image_mode = "weekly") {
  if (now == 0 || !lw_schedule.ok()) return "";
  uint32_t mid;
  lw_cur_slot(now, mid);
  const LwDaySchedule *day[2] = {nullptr, nullptr};
  for (size_t i = 0; i < lw_schedule.days.size(); i++) {
    int64_t diff = (int64_t) lw_schedule.days[i].ts - (int64_t) mid;
    if (diff > -6 * 3600 && diff < 6 * 3600) day[0] = &lw_schedule.days[i];
    else if (diff > 18 * 3600 && diff < 30 * 3600) day[1] = &lw_schedule.days[i];
  }
  std::string m = lw_compose_message(day[0], day[1], group, region, image_mode);
  if (m.empty()) return "";
  return m + "\n🧪 <i>Тест: повідомлення надіслано кнопкою зі сторінки</i>\n";
}

// Хеш рядка (FNV-1a); значення 0 ("ще не бачили") і 2 ("оголошення немає") зарезервовані
inline uint32_t lw_hash_str(const std::string &s) {
  uint32_t x = 2166136261u;
  for (size_t i = 0; i < s.size(); i++) { x ^= (uint8_t) s[i]; x *= 16777619u; }
  return x < 3 ? x + 3 : x;
}

inline std::string lw_html_escape(const std::string &s) {
  std::string r;
  for (size_t i = 0; i < s.size(); i++) {
    if (s[i] == '&') r += "&amp;";
    else if (s[i] == '<') r += "&lt;";
    else if (s[i] == '>') r += "&gt;";
    else r += s[i];
  }
  return r;
}

// ---- Фільтр району для оголошень оператора -------------------------------------------------
// Оператор пише одним текстом на всю область («... частково Обухівський район»). Якщо в тексті названо райони
// і серед них немає вашого - оголошення не надсилається. Якщо районів не названо або район не вибрано - надсилається.
inline std::string lw_lower_ua(const std::string &s) {
  std::string r;
  r.reserve(s.size());
  for (size_t i = 0; i < s.size(); i++) {
    unsigned char c = (unsigned char) s[i];
    if (c < 0x80) { r += (c >= 'A' && c <= 'Z') ? (char) (c + 32) : (char) c; continue; }
    if (i + 1 < s.size()) {
      unsigned char d = (unsigned char) s[i + 1];
      if (c == 0xD0) {
        if (d >= 0x90 && d <= 0x9F) { r += (char) 0xD0; r += (char) (d + 0x20); i++; continue; }   // А-П
        if (d >= 0xA0 && d <= 0xAF) { r += (char) 0xD1; r += (char) (d - 0x20); i++; continue; }   // Р-Я
        if (d == 0x84) { r += (char) 0xD1; r += (char) 0x94; i++; continue; }                        // Є
        if (d == 0x86) { r += (char) 0xD1; r += (char) 0x96; i++; continue; }                        // І
        if (d == 0x87) { r += (char) 0xD1; r += (char) 0x97; i++; continue; }                        // Ї
      }
      if (c == 0xD2 && d == 0x90) { r += (char) 0xD2; r += (char) 0x91; i++; continue; }            // Ґ
    }
    r += (char) c;
  }
  return r;
}

struct LwWord { size_t b, e; };

// Слова: літери (латиниця і двобайтова кирилиця), апостроф ' і дефіс між літерами.
inline std::vector<LwWord> lw_words(const std::string &s) {
  std::vector<LwWord> w;
  size_t i = 0, n = s.size();
  auto letter = [&](size_t p) -> size_t {      // довжина літери в позиції p (0 - не літера)
    unsigned char c = (unsigned char) s[p];
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')) return 1;
    if (c >= 0xD0 && c <= 0xD3 && p + 1 < n) return 2;
    return 0;
  };
  while (i < n) {
    size_t l = letter(i);
    if (!l) { i++; continue; }
    size_t b = i;
    i += l;
    while (i < n) {
      l = letter(i);
      if (l) { i += l; continue; }
      if ((s[i] == '\'' || s[i] == '-') && i + 1 < n && letter(i + 1)) { i++; continue; }
      break;
    }
    w.push_back({b, i});
  }
  return w;
}

inline bool lw_district_match(const std::string &text, const std::string &district) {
  std::string dl = lw_lower_ua(district);
  std::vector<std::string> want;
  size_t p = 0;
  while (p <= dl.size()) {
    size_t q = dl.find_first_of(",;", p);
    if (q == std::string::npos) q = dl.size();
    std::string part = dl.substr(p, q - p);
    size_t a = part.find_first_not_of(" ");
    size_t z = part.find_last_not_of(" ");
    if (a != std::string::npos) {
      part = part.substr(a, z - a + 1);
      size_t chars = 0;
      for (size_t k = 0; k < part.size(); k++) if (((unsigned char) part[k] & 0xC0) != 0x80) chars++;
      size_t keep = chars > 7 ? chars - 3 : 4;     // «Білоцерківський» -> «білоцерківсь», щоб ловити «Білоцерківського»
      if (keep > chars) keep = chars;
      size_t cnt = 0, cut = part.size();
      for (size_t k = 0; k < part.size(); k++) {
        if (((unsigned char) part[k] & 0xC0) != 0x80) { if (cnt == keep) { cut = k; break; } cnt++; }
      }
      want.push_back(part.substr(0, cut));
    }
    p = q + 1;
  }
  if (want.empty()) return true;
  std::string t = lw_lower_ua(text);
  std::vector<LwWord> w = lw_words(t);
  std::vector<std::string> mention;
  auto word = [&](size_t i) { return t.substr(w[i].b, w[i].e - w[i].b); };
  for (size_t i = 1; i < w.size(); i++) {
    if (word(i).compare(0, 10, "район") != 0 || word(i).size() < 10) continue;      // «район», «районі», «районів» ...
    size_t k = i - 1;
    mention.push_back(word(k));
    while (k >= 1) {
      std::string gap = t.substr(w[k - 1].e, w[k].b - w[k - 1].e);
      if (gap.find(',') != std::string::npos) { mention.push_back(word(k - 1)); k--; continue; }
      std::string pw = word(k - 1);
      if (k >= 2 && (pw == "та" || pw == "і" || pw == "й" || pw == "або")) { mention.push_back(word(k - 2)); k -= 2; continue; }
      break;
    }
  }
  if (mention.empty()) return true;
  for (auto &m : mention)
    for (auto &s : want)
      if (m.compare(0, s.size(), s) == 0 && m.size() >= s.size()) return true;
  return false;
}

// Повідомлення про нове або змінене оголошення оператора ("" - нічого надсилати). seen - збережений хеш.
// Перший запуск (seen == 0) лише запам'ятовує поточний текст, не надсилаючи його.
inline std::string lw_detect_attention(uint32_t &seen, const std::string &district = "") {
  uint32_t h = lw_attention.empty() ? 2 : lw_hash_str(lw_attention);
  if (h == seen) return "";
  bool first = (seen == 0);
  seen = h;
  if (first || h == 2) return "";
  if (!lw_district_match(lw_attention, district)) return "";      // оголошення про інший район
  std::string t = lw_attention;
  if (t.size() > 900) t = t.substr(0, 900) + "…";
  return "⚠️ <b>Повідомлення від оператора</b>\n\n" + lw_html_escape(t) + "\n";
}

// Порівнює новий графік зі збереженим (останні відомі хеші сьогодні/завтра) і повертає повідомлення про зміни.
// Перший запуск (немає збережених хешів) - тихо запам'ятовує. Нова доба "завтра" теж вважається оновленням.
inline std::vector<std::string> lw_detect_changes(uint32_t now, const std::string &group, const std::string &region,
                                                  uint32_t &ts0, uint32_t &h0, uint32_t &ts1, uint32_t &h1,
                                                  const std::string &image_mode = "weekly", uint8_t *prev = nullptr,
                                                  bool replace = true, const std::string &new_day_image = "days",
                                                  uint8_t *struck = nullptr) {
  // replace=true: старі години закреслюються, повідомлення позначається (нове видалить попереднє за той самий день)
  // prev[0..47] - слоти доби ts0, prev[48..95] - слоти доби ts1, prev[96] == 1 - масив заповнений
  // struck[0..16] - закреслені години доби ts0, struck[17..33] - доби ts1 (накопичуються протягом доби)
  std::vector<std::string> out;
  if (now == 0 || !lw_schedule.ok()) return out;
  uint32_t mid;
  lw_cur_slot(now, mid);
  const LwDaySchedule *day[2] = {nullptr, nullptr};
  for (size_t i = 0; i < lw_schedule.days.size(); i++) {
    int64_t diff = (int64_t) lw_schedule.days[i].ts - (int64_t) mid;
    if (diff > -6 * 3600 && diff < 6 * 3600) day[0] = &lw_schedule.days[i];
    else if (diff > 18 * 3600 && diff < 30 * 3600) day[1] = &lw_schedule.days[i];
  }
  bool had_baseline = (ts0 != 0 || ts1 != 0);
  bool any_change = false;
  bool real_change = false;   // змінилась доба, яку вже знали (є що закреслювати і є картинка змін)
  uint32_t nts[2] = {0, 0};
  uint32_t nh[2] = {0, 0};
  const uint8_t *oldp[2] = {nullptr, nullptr};   // попередні слоти змінених діб (для закреслення)
  bool prev_ok = prev && prev[96] == 1;
  uint8_t nst[2][17];   // нові списки закреслених годин для ts0/ts1 цього запуску
  for (int k = 0; k < 2; k++) for (int i = 0; i < 17; i++) nst[k][i] = 0;
  for (int k = 0; k < 2; k++) {
    if (!day[k]) continue;
    nts[k] = day[k]->ts;
    nh[k] = lw_hash_day(*day[k]);
    bool found = false, changed = false;
    if (ts0 == nts[k]) {
      found = true; changed = (h0 != nh[k]);
      if (changed && prev_ok && replace) oldp[k] = prev;
      if (struck && replace) for (int i = 0; i < 17; i++) nst[k][i] = struck[i];
    } else if (ts1 == nts[k]) {
      found = true; changed = (h1 != nh[k]);
      if (changed && prev_ok && replace) oldp[k] = prev + 48;
      if (struck && replace) for (int i = 0; i < 17; i++) nst[k][i] = struck[17 + i];
    }
    bool send = false;
    // Доба, якої ще не бачили, теж привід надіслати графік: джерело часто публікує "сьогодні" вже вранці, коли
    // щоденне повідомлення о 00:05 пропущено через відсутність даних.
    if (had_baseline) send = found ? changed : true;
    if (send) any_change = true;
    if (send && found) real_change = true;
  }
  uint8_t keep[2][48];   // слоти, які запам'ятаємо (копія, бо prev переписується нижче)
  for (int k = 0; k < 2; k++) {
    for (int i = 0; i < 48; i++) keep[k][i] = 0;
  }
  // Оновлюємо закреслені години: старі інтервали, яких у новому графіку немає, додаємо до списку доби;
  // інтервали, що знову є в графіку, зі списку прибираємо.
  for (int k = 0; k < 2; k++) {
    if (!day[k] || !replace) continue;
    std::vector<std::pair<int, int>> cur;
    for (int i = 0; i < 48;) {
      if (day[k]->slot[i] == 1) { int s0 = i; while (i < 48 && day[k]->slot[i] == 1) i++; cur.push_back({s0, i}); } else i++;
    }
    if (oldp[k]) {
      for (int i = 0; i < 48;) {
        if (oldp[k][i] == 1) {
          int s0 = i;
          while (i < 48 && oldp[k][i] == 1) i++;
          bool same = false;
          for (size_t m = 0; m < cur.size(); m++) if (cur[m].first == s0 && cur[m].second == i) same = true;
          if (!same) lw_struck_add(nst[k], s0, i);
        } else i++;
      }
    }
    for (size_t m = 0; m < cur.size(); m++) lw_struck_remove(nst[k], cur[m].first, cur[m].second);
  }
  if (any_change) {
    // Лише нові доби (змін старих немає): кольорової картинки змін не існує, беремо звичайну картинку дня
    std::string m = real_change
        ? lw_compose_message(day[0], day[1], group, region, image_mode, true,
                             (replace && nst[0][0]) ? nst[0] : nullptr, (replace && nst[1][0]) ? nst[1] : nullptr)
        : lw_compose_message(day[0], day[1], group, region, new_day_image, false,
                             (replace && nst[0][0]) ? nst[0] : nullptr, (replace && nst[1][0]) ? nst[1] : nullptr);   // закреслені години сьогодні лишаються
    if (!m.empty()) out.push_back(replace ? std::string(LW_SCH_MARK) + m : m);
  }
  bool have[2] = {false, false};
  for (int k = 0; k < 2; k++) {
    if (!day[k]) continue;
    have[k] = true;
    for (int i = 0; i < 48; i++) keep[k][i] = day[k]->slot[i];
  }
  // Якщо якоїсь доби в джерелі тимчасово немає - не стираємо її хеш (інакше вона знову здасться "новою")
  uint32_t ots[2] = {ts0, ts1};
  uint32_t oh[2] = {h0, h1};
  for (int k = 0; k < 2; k++) {
    if (nts[k] != 0) continue;
    for (int j = 0; j < 2; j++) {
      int64_t diff = (int64_t) ots[j] - (int64_t) mid;
      bool inrange = k == 0 ? (diff > -6 * 3600 && diff < 6 * 3600) : (diff > 18 * 3600 && diff < 30 * 3600);
      if (ots[j] != 0 && inrange) {
        nts[k] = ots[j]; nh[k] = oh[j];
        if (prev_ok) { for (int i = 0; i < 48; i++) keep[k][i] = prev[j * 48 + i]; have[k] = true; }
        if (struck && replace) for (int i = 0; i < 17; i++) nst[k][i] = struck[j * 17 + i];
      }
    }
  }
  ts0 = nts[0]; h0 = nh[0]; ts1 = nts[1]; h1 = nh[1];
  if (struck) for (int k = 0; k < 2; k++) for (int i = 0; i < 17; i++) struck[k * 17 + i] = replace ? nst[k][i] : 0;
  if (prev) {
    for (int k = 0; k < 2; k++) for (int i = 0; i < 48; i++) prev[k * 48 + i] = keep[k][i];
    prev[96] = (have[0] || have[1]) ? 1 : 0;
  }
  return out;
}

// ---------------------------------------------------------------- клієнт сервера керування (lw-server)
// Перевірка значень налаштувань, які сервер просить змінити: ті самі правила, що й на сервері.
inline bool lw_fleet_setting_ok(const std::string &key, const std::string &v) {
  auto in = [&](std::initializer_list<const char *> l) {
    for (auto *s : l) if (v == s) return true;
    return false;
  };
  if (key == "schedule_image") return in({"changes", "weekly", "days", "none"});
  if (key == "daily_image") return in({"days", "weekly", "none"});
  if (key == "schedule_messages") return in({"replace", "all"});
  if (key == "schedule_sender") return in({"board", "server"});
  if (key == "weekly_report") return in({"on", "off"});
  if (key == "wifi_power") return in({"8.5", "11", "13", "15", "17", "18.5", "20"});
  if (key == "outage_district") {
    if (v.size() > 60) return false;
    for (char ch : v) {
      unsigned char c = (unsigned char) ch;
      if (c >= 0x80 || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == ' ' || c == ',' || c == ';' || c == '\'' || c == '-') continue;
      return false;
    }
    return true;
  }
  if (key == "telegram_chat_id" || key == "telegram_group_id") {
    if (v.empty()) return key == "telegram_group_id";
    size_t i = (v[0] == '-') ? 1 : 0;
    if (v.size() - i < 5 || v.size() - i > 18) return false;
    for (; i < v.size(); i++) if (v[i] < '0' || v[i] > '9') return false;
    return true;
  }
  if (key == "telegram_token") {
    size_t c = v.find(':');
    if (c == std::string::npos || c < 6 || v.size() < c + 31 || v.size() > c + 65) return false;
    for (size_t i = 0; i < c; i++) if (v[i] < '0' || v[i] > '9') return false;
    for (size_t i = c + 1; i < v.size(); i++) {
      char ch = v[i];
      if (!((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '_' || ch == '-')) return false;
    }
    return true;
  }
  if (key == "web_password" || key == "ota_password" || key == "ap_password") {
    size_t lo = key == "ap_password" ? 8 : 4, hi = key == "ap_password" ? 63 : 64;
    if (v.size() < lo || v.size() > hi) return false;
    for (char ch : v) if (ch < 0x20 || ch > 0x7e) return false;
    return true;
  }
  if (key == "web_username") {
    if (v.empty() || v.size() > 32) return false;
    for (char ch : v) if (ch < 0x21 || ch > 0x7e) return false;
    return true;
  }
  if (key == "web_port") {
    if (v.empty() || v.size() > 5) return false;
    for (char ch : v) if (ch < '0' || ch > '9') return false;
    int n = atoi(v.c_str());
    return n == 80 || (n >= 1024 && n <= 65535 && n != 6053 && n != 3232);
  }
  if (key == "outage_group") {
    if (v.size() < 6 || v.size() > 8 || v.rfind("GPV", 0) != 0) return false;
    size_t dot = v.find('.', 3);
    if (dot == std::string::npos || dot == 3 || dot + 2 != v.size()) return false;
    for (size_t i = 3; i < dot; i++) if (v[i] < '0' || v[i] > '9') return false;
    return v[dot + 1] >= '0' && v[dot + 1] <= '9';
  }
  if (key == "outage_region") {
    if (v.size() < 2 || v.size() > 56) return false;
    for (char c : v) {
      bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '/';
      if (!ok) return false;
    }
    size_t sl = v.find('/');
    if (sl != std::string::npos) return (v.rfind("oe/", 0) == 0 || v.rfind("vn/", 0) == 0) && v.find('/', sl + 1) == std::string::npos && v.size() >= 6;
    return true;
  }
  return false;
}

// Прошивку приймаємо лише з адреси нашого сервера і з коректною контрольною сумою MD5 (32 hex-символи).
// Звіт від сервера: картинка лежить лише на нашому хості в /r/, ім'я - цифри, дефіси, hex і .png
inline bool lw_report_ok(const std::string &url, const std::string &host) {
  std::string pre = "https://" + host + "/r/";
  if (url.rfind(pre, 0) != 0 || url.size() > pre.size() + 64 || url.size() < pre.size() + 8) return false;
  if (url.compare(url.size() - 4, 4, ".png") != 0) return false;
  for (size_t i = pre.size(); i < url.size(); i++) {
    char c = url[i];
    if (!((c >= 'a' && c <= 'f') || (c >= '0' && c <= '9') || c == '-' || c == '.' || c == 'p' || c == 'n' || c == 'g')) return false;
  }
  return url.find("..") == std::string::npos;
}

// Потужність передавача Wi-Fi (дБ) застосовується одразу, без перезавантаження. ESPHome перевстановлює свою (з YAML) після кожного підключення,
// тому цю функцію викликаємо і при зміні налаштування, і після кожного підключення до Wi-Fi.
inline void lw_apply_tx_power(const std::string &v) {
  float d = atof(v.c_str());
  if (d < 8.5f || d > 20.0f) return;
  esp_wifi_set_max_tx_power((int8_t) (d * 4.0f + 0.5f));
}

inline bool lw_fleet_update_ok(const std::string &url, const std::string &md5, const std::string &host) {
  if (md5.size() != 32) return false;
  for (char c : md5) if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
  std::string pre = "https://" + host + "/fw/";
  if (url.rfind(pre, 0) != 0 || url.size() > pre.size() + 64) return false;
  for (size_t i = pre.size(); i < url.size(); i++) {
    char c = url[i];
    bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-' || c == '/';
    if (!ok) return false;
  }
  return url.find("..") == std::string::npos;
}
