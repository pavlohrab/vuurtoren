/* The story and the news of the day on Home and How it works, from the file that the news job writes each
   morning (server/nlp/src/vuurtoren_nlp/today.py). The page holds a real example with its date. It stays
   when the file is late or not complete. */
(() => {
  const FILE = "https://data.vuurtoren.app/news/nl/today.json";
  const WAIT = 3000;
  const MONTHS =
    "January February March April May June July August September October November December".split(
      " ",
    );
  // The first three sheets of covers are in the style sheet already. The covers after them are single pictures.
  const SHEETS = ["--img-cov", "--img-cov-d", "--img-cov-s"];
  const LAST_COVER = 71;

  const text = (value) => {
    if (typeof value !== "string" || !value.trim()) throw new Error("a text is missing");
    return value.trim();
  };
  const entry = ({ title, start, words, cover }) => {
    if (!Array.isArray(start) || !start.length) throw new Error("no sentences");
    if (!Number.isInteger(words) || words < 1) throw new Error("no words");
    if (!Number.isInteger(cover) || cover < 0 || cover > LAST_COVER) throw new Error("no cover");
    return { title: text(title), start: start.map(text), words, cover };
  };
  // A real day, not before the example and not after today in the Netherlands.
  const dateOf = (value, example) => {
    const day = new Date(text(value) + "T00:00:00Z");
    if (day.toISOString().slice(0, 10) !== value) throw new Error("no such day");
    const now = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Amsterdam" }).format();
    if (value < example || value > now) throw new Error("a wrong day");
    return value;
  };
  const httpsOf = (value) => {
    const url = new URL(text(value));
    if (url.protocol !== "https:") throw new Error("not an https address");
    return url.href;
  };

  const pictureOf = (cover) => `img/covers/${cover}.webp`;
  const ready = async (cover) => {
    if (cover < SHEETS.length * 12) return;
    const picture = new Image();
    picture.src = pictureOf(cover);
    await picture.decode();
  };
  const paint = (art, cover) => {
    const sheet = SHEETS[Math.floor(cover / 12)];
    const place = cover % 12;
    art.style.backgroundImage = sheet ? `var(${sheet})` : `url("${pictureOf(cover)}")`;
    art.style.backgroundSize = sheet ? "" : "100% 100%";
    art.style.setProperty("--c", place % 4);
    art.style.setProperty("--r", Math.floor(place / 4));
  };

  // Does the element stay as high as it was?
  const holds = (el, height) => el.getBoundingClientRect().height <= height + 0.5;

  // Puts one text in its place. The place keeps its height, so nothing below it moves: a sentence that
  // doesn't fit stays out, and when the first one is too long its last words do. False when that leaves
  // fewer than six words.
  const put = (item, height, { title, start, words, cover }) => {
    const [picture, box] = item.children;
    const find = (name) => box.querySelector(".v-day-" + name);
    find("t").textContent = title;
    find("m").lastChild.textContent = ` ${words.toLocaleString("en")} words`;
    const fits = (sentences) => {
      find("s").textContent = sentences;
      return holds(box, height);
    };
    let count = start.length;
    while (count && !fits(start.slice(0, count).join(" "))) count--;
    if (!count) {
      const some = start[0].split(/\s+/);
      do some.pop();
      while (some.length > 5 && !fits(some.join(" ").replace(/[,;:]$/, "") + "…"));
      if (some.length < 6) return false;
    }
    box.style.minHeight = height + "px";
    picture.querySelector(".cov-t").textContent = title;
    paint(picture.querySelector(".cov-art"), cover);
    return true;
  };

  const putDate = (day, date) => {
    const title = day.querySelector(".v-day-h");
    const { height } = title.getBoundingClientRect();
    const time = title.querySelector("time");
    const [year, month, number] = date.split("-").map(Number);
    const name = MONTHS[month - 1];
    time.dateTime = date;
    time.textContent = `${number} ${name} ${year}`;
    // A longer month must not take one more line.
    if (!holds(title, height)) time.textContent = `${number} ${name.slice(0, 3)} ${year}`;
    title.style.minHeight = height + "px";
    return holds(title, height);
  };

  const show = (day, { date, story, news, source }) => {
    const example = day.cloneNode(true);
    const [first, second] = day.querySelector("ul").children;
    const [one, two] = [first, second].map((li) => li.children[1].getBoundingClientRect().height);
    const link = second.querySelector(".v-day-k a");
    link.textContent = source.name;
    link.href = source.url;
    if (!putDate(day, date) || !put(first, one, story) || !put(second, two, news)) {
      day.replaceWith(example);
      return;
    }
    // Another width breaks the lines in other places, and then the height is free again.
    const width = innerWidth;
    addEventListener("resize", () => {
      if (innerWidth === width) return;
      for (const el of day.querySelectorAll('[style*="min-height"]')) el.style.minHeight = "";
    });
  };

  const load = async (day) => {
    const late = new AbortController();
    const timer = setTimeout(() => late.abort(), WAIT);
    try {
      // The network in front of the data host can keep an old copy, so the hour is in the address, as in
      // the app (apps/web/src/services/news.ts).
      const answer = await fetch(`${FILE}?h=${Math.floor(Date.now() / 3600000)}`, {
        cache: "no-cache",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: late.signal,
      });
      if (!answer.ok) return;
      const file = await answer.json();
      const { name, url } = file.news.source;
      const today = {
        date: dateOf(file.date, day.querySelector("time").dateTime),
        story: entry(file.story),
        news: entry(file.news),
        source: { name: text(name), url: httpsOf(url) },
      };
      await Promise.all([ready(today.story.cover), ready(today.news.cover), document.fonts.ready]);
      if (!late.signal.aborted) show(day, today);
    } catch {
      // The example stays.
    } finally {
      clearTimeout(timer);
    }
  };

  const day = document.querySelector(".v-day");
  const near = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      near.disconnect();
      load(day);
    },
    { rootMargin: "600px" },
  );
  near.observe(day);
})();
