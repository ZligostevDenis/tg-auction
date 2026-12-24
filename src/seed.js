function hoursFrom(now, hours) {
  return new Date(now + hours * 60 * 60 * 1000).toISOString();
}

export function createSeedData(now = Date.now()) {
  const products = [
    {
      id: 'rtx-5070-ti',
      name: 'GeForce RTX 5070 Ti 16GB',
      category: 'Видеокарты',
      shortDescription: '16 ГБ GDDR7 · трассировка лучей · DLSS 4',
      description:
        'Флагманская видеокарта для гейминга в 2K и 4K. Трёхвентиляторное охлаждение, заводской разгон и тихий режим работы. Карта новая, в заводской упаковке.',
      specs: {
        Память: '16 ГБ GDDR7',
        Интерфейс: 'PCIe 5.0 x16',
        Охлаждение: '3 вентилятора',
        Питание: 'Рекомендуемый БП 750 Вт',
        Состояние: 'Новая, запечатана',
        Гарантия: '12 месяцев',
      },
      image: '/images/gpu.svg',
      startingBid: 79000,
      minIncrement: 1000,
      endsAt: hoursFrom(now, 52),
      featured: true,
      condition: 'Новая',
    },
    {
      id: 'ryzen-7-9800x3d',
      name: 'AMD Ryzen 7 9800X3D',
      category: 'Процессоры',
      shortDescription: '8 ядер / 16 потоков · 3D V-Cache · AM5',
      description:
        'Лучший игровой процессор на архитектуре Zen 5 с дополнительным кэшем 3D V-Cache. В комплекте оригинальная коробка, кулер и гарантийный талон.',
      specs: {
        Ядра: '8 ядер / 16 потоков',
        Частота: 'до 5.2 ГГц',
        Кэш: '96 МБ (3D V-Cache)',
        Сокет: 'AM5',
        Состояние: 'Новый',
        Гарантия: '36 месяцев',
      },
      image: '/images/cpu.svg',
      startingBid: 39000,
      minIncrement: 500,
      endsAt: hoursFrom(now, 26),
      featured: true,
      condition: 'Новый',
    },
    {
      id: 'asus-rog-x870e',
      name: 'ASUS ROG Strix X870E-E Gaming',
      category: 'Материнские платы',
      shortDescription: 'AM5 · DDR5 · PCIe 5.0 · Wi-Fi 7',
      description:
        'Топовая материнская плата для сборок на AM5. Мощный VRM, PCIe 5.0 для видеокарты и накопителей, Wi-Fi 7, 2.5G Ethernet и развитая ARGB-подсветка.',
      specs: {
        Сокет: 'AM5',
        Память: '4× DDR5 до 8000+ МТ/с',
        Слоты: 'PCIe 5.0 x16, 2× M.2 PCIe 5.0',
        Сеть: '2.5G LAN, Wi-Fi 7',
        Состояние: 'Новая',
        Гарантия: '36 месяцев',
      },
      image: '/images/motherboard.svg',
      startingBid: 28000,
      minIncrement: 500,
      endsAt: hoursFrom(now, 100),
      featured: false,
      condition: 'Новая',
    },
    {
      id: 'kingston-fury-32gb',
      name: 'Kingston FURY Beast 32GB DDR5-6000',
      category: 'Память',
      shortDescription: '2×16 ГБ · CL30 · EXPO/XMP · RGB',
      description:
        'Быстрый комплект оперативной памяти DDR5 для игровых и рабочих станций. Контроль качества и радиаторы FURY Beast с мягкой RGB-подсветкой.',
      specs: {
        Объём: '32 ГБ (2×16 ГБ)',
        Частота: '6000 МТ/с',
        Тайминги: 'CL30-36-36',
        Профили: 'AMD EXPO / Intel XMP 3.0',
        Подсветка: 'RGB',
        Гарантия: 'Пожизненная',
      },
      image: '/images/ram.svg',
      startingBid: 8500,
      minIncrement: 250,
      endsAt: hoursFrom(now, 18),
      featured: false,
      condition: 'Новая, запечатана',
    },
    {
      id: 'samsung-990-pro-2tb',
      name: 'Samsung 990 PRO 2TB NVMe M.2',
      category: 'Накопители',
      shortDescription: 'PCIe 4.0 · до 7450 МБ/с · 2 ТБ',
      description:
        'Один из самых быстрых потребительских SSD. Отлично подходит для системы, игр и монтажа видео. Накопитель новый, без наработки.',
      specs: {
        Объём: '2 ТБ',
        Интерфейс: 'M.2 NVMe, PCIe 4.0 x4',
        Чтение: 'до 7450 МБ/с',
        Запись: 'до 6900 МБ/с',
        Ресурс: '1200 TBW',
        Гарантия: '60 месяцев',
      },
      image: '/images/ssd.svg',
      startingBid: 12000,
      minIncrement: 250,
      endsAt: hoursFrom(now, 78),
      featured: false,
      condition: 'Новый',
    },
    {
      id: 'corsair-rm850x',
      name: 'Corsair RM850x 850W 80+ Gold',
      category: 'Блоки питания',
      shortDescription: '850 Вт · модульный · тихий вентилятор',
      description:
        'Надёжный полностью модульный блок питания с сертификатом 80 PLUS Gold и японскими конденсаторами. Достаточно мощности для сборки с флагманской видеокартой.',
      specs: {
        Мощность: '850 Вт',
        Сертификат: '80 PLUS Gold',
        Кабели: 'Полностью модульные',
        Стандарт: 'ATX 3.1, PCIe 5.1',
        Вентилятор: '140 мм, режим 0 дБ',
        Гарантия: '10 лет',
      },
      image: '/images/psu.svg',
      startingBid: 9500,
      minIncrement: 250,
      endsAt: hoursFrom(now, 60),
      featured: false,
      condition: 'Новый',
    },
    {
      id: 'lian-li-o11-evo',
      name: 'Lian Li O11 Dynamic EVO',
      category: 'Корпуса',
      shortDescription: 'Mid-Tower · закалённое стекло · E-ATX',
      description:
        'Легендарный корпус с панорамным стеклом и продуманной вентиляцией. Поддерживает E-ATX платы, длинные видеокарты и до трёх радиаторов СЖО.',
      specs: {
        'Форм-фактор': 'Mid-Tower / E-ATX',
        Материалы: 'Сталь, закалённое стекло, алюминий',
        Вентиляторы: 'До 10× 120 мм',
        СЖО: 'До 3× 360 мм',
        Цвет: 'Чёрный',
        Гарантия: '24 месяца',
      },
      image: '/images/case.svg',
      startingBid: 11000,
      minIncrement: 250,
      endsAt: hoursFrom(now, 120),
      featured: false,
      condition: 'Новый',
    },
    {
      id: 'arctic-liquid-freezer-iii-360',
      name: 'ARCTIC Liquid Freezer III 360',
      category: 'Охлаждение',
      shortDescription: 'СЖО 360 мм · тихие вентиляторы · VRM-обдув',
      description:
        'Производительная система жидкостного охлаждения с радиатором 360 мм, вентилятором на водоблоке для обдува VRM и длинной гарантией производителя.',
      specs: {
        Радиатор: '360 мм',
        Вентиляторы: '3× 120 мм P12 PWM',
        Сокеты: 'AM5 / AM4 / LGA 1700 / 1851',
        Подсветка: 'Без подсветки',
        'Уровень шума': 'до 22.5 дБА',
        Гарантия: '72 месяца',
      },
      image: '/images/cooler.svg',
      startingBid: 7800,
      minIncrement: 200,
      endsAt: hoursFrom(now, 40),
      featured: false,
      condition: 'Новое',
    },
    {
      id: 'lg-ultragear-27gr95qe',
      name: 'LG UltraGear 27GR95QE OLED 240Hz',
      category: 'Мониторы',
      shortDescription: '27" QHD OLED · 240 Гц · 0.03 мс',
      description:
        'Игровой OLED-монитор с мгновенным откликом 0.03 мс, частотой 240 Гц и глубоким чёрным цветом. Один из лучших экранов для киберспорта и AAA-игр.',
      specs: {
        Диагональ: '26.5 дюйма',
        Матрица: 'OLED QHD 2560×1440',
        Частота: '240 Гц',
        Отклик: '0.03 мс (GtG)',
        Разъёмы: '2× HDMI 2.1, DisplayPort 1.4, USB',
        Гарантия: '24 месяца',
      },
      image: '/images/monitor.svg',
      startingBid: 62000,
      minIncrement: 1000,
      endsAt: hoursFrom(now, 144),
      featured: true,
      condition: 'Новый',
    },
    {
      id: 'keychron-q1-pro',
      name: 'Keychron Q1 Pro Wireless',
      category: 'Периферия',
      shortDescription: '75% · гasket-mount · алюминий · hot-swap',
      description:
        'Премиальная механическая клавиатура в алюминиевом корпусе с gasket-mount конструкцией, беспроводным подключением и возможностью горячей замены переключателей.',
      specs: {
        Формат: '75% (82 клавиши)',
        Корпус: 'Алюминий, CNC',
        Подключение: 'Bluetooth 5.1 / USB-C',
        Переключатели: 'Gateron Jupiter Brown',
        Особенности: 'Hot-swap, QMK/VIA, RGB',
        Гарантия: '12 месяцев',
      },
      image: '/images/keyboard.svg',
      startingBid: 14500,
      minIncrement: 250,
      endsAt: hoursFrom(now, 70),
      featured: false,
      condition: 'Новая',
    },
  ];

  const demoUsers = [
    { id: 900000001, userName: 'Алексей К.', username: 'alexey_demo', isDemo: true },
    { id: 900000002, userName: 'Марина', username: 'marina_demo', isDemo: true },
    { id: 900000003, userName: 'Игорь', username: 'igor_demo', isDemo: true },
  ];

  let bidSeq = 0;
  const seedBid = (productId, userId, amount, minutesAgo) => {
    const author = demoUsers.find((u) => u.id === userId);
    bidSeq += 1;
    return {
      id: `seed-bid-${bidSeq}`,
      productId,
      userId: author.id,
      userName: author.userName,
      username: author.username,
      amount,
      createdAt: new Date(now - minutesAgo * 60 * 1000).toISOString(),
      isDemo: true,
    };
  };

  const bids = [
    seedBid('rtx-5070-ti', 900000001, 79000, 480),
    seedBid('rtx-5070-ti', 900000002, 80000, 360),
    seedBid('rtx-5070-ti', 900000003, 81000, 240),
    seedBid('rtx-5070-ti', 900000002, 82000, 47),
    seedBid('ryzen-7-9800x3d', 900000002, 39000, 300),
    seedBid('ryzen-7-9800x3d', 900000001, 39500, 120),
    seedBid('ryzen-7-9800x3d', 900000003, 40000, 18),
    seedBid('kingston-fury-32gb', 900000003, 8500, 1320),
    seedBid('kingston-fury-32gb', 900000001, 8750, 180),
    seedBid('kingston-fury-32gb', 900000002, 9000, 60),
    seedBid('lg-ultragear-27gr95qe', 900000001, 62000, 1800),
    seedBid('lg-ultragear-27gr95qe', 900000002, 63000, 1560),
    seedBid('arctic-liquid-freezer-iii-360', 900000002, 7800, 540),
    seedBid('arctic-liquid-freezer-iii-360', 900000003, 8000, 40),
  ];

  return {
    meta: {
      version: 1,
      seededAt: new Date(now).toISOString(),
    },
    products,
    bids,
    users: {},
  };
}

export const DEMO_USER_IDS = new Set([900000001, 900000002, 900000003]);
