# Прошивка Light Watcher (ESPHome)

Прошивка для **ESP32-C3** і **ESP32-C6** на ESPHome. Налаштовується з браузера й працює з Home Assistant. Схема та корпус (автор Станіслав) лежать у папці [`Hardware`](../Hardware/), загальний опис проєкту в [головному README](../README.md).

Сайт проєкту з інструкціями та готовими файлами прошивки: <https://light-watcher.pp.ua>

## Що вміє

- Моніторинг наявності живлення через дільник напруги на АЦП (схема з оригінального проєкту).
- Сповіщення в Telegram прямо з плати, без Home Assistant: у приватний чат, групу або канал.
- Сутності в Home Assistant через ESPHome API (за бажанням).
- Графіки відключень вашого регіону картинкою в Telegram.
- Налаштування з веб-сторінки плати: Wi-Fi, Telegram, регіон і черга, логін і пароль, потужність Wi-Fi.
- Оновлення прошивки з веб-сторінки та вибір потужності Wi-Fi з автоматичним відкатом, якщо зв'язок пропав.
- Перший запуск без перекомпіляції: плата піднімає точку доступу `Light-Watcher-Setup` (`http://192.168.4.1`), особисті дані в прошивку не вшиваються.

## Файли

| Файл | Призначення |
| :--- | :--- |
| `light-watcher-universal-c3.yaml` | конфіг ESPHome для ESP32-C3 |
| `light-watcher-universal-c6.yaml` | конфіг ESPHome для ESP32-C6 |
| `light_watcher.h`, `light_watcher.js` | код прошивки та веб-сторінки плати (лежать поруч із YAML) |
| `secrets_example.yaml` | приклад `secrets.yaml` |
| `ha_light_card.yaml` | картка для Home Assistant (необов'язково) |

## Збірка

1. Покладіть усі файли в одну папку.
2. `esphome compile light-watcher-universal-c3.yaml` (або `...-c6.yaml`).
3. Для першого прошивання через USB візьміть `firmware.factory.bin` і прошийте на <https://web.esphome.io/>. Для оновлень через панель потрібен `firmware.ota.bin`.
4. Пін дільника змінюється в рядку `adc_pin` угорі YAML (за замовчуванням `GPIO3`).
5. Номер версії змінюйте в `fw_version` при кожному випуску.

Збірку для ESP32-C6 перевірено з ESPHome 2026.11.3.

## Подяка та ліцензія

Ідея, схема та корпус: Станіслав, [Stanislav-developer/Light_Watcher](https://github.com/Stanislav-developer/Light_Watcher), ліцензія MIT. Ця папка поширюється на тих самих умовах (MIT, див. `LICENSE` у корені репозиторію).
