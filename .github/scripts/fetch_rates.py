#!/usr/bin/env python3
"""Read the Central Bank of Egypt exchange rates page and write rates.json.

Nothing is written unless the page parsed cleanly and the numbers passed the
sanity checks, so a bad fetch leaves the previous file exactly as it was.
Standard library only: the runner needs no packages.
"""
import json
import re
import sys
import urllib.request
from datetime import datetime, timezone, date

PAGE = "https://www.cbe.org.eg/en/economic-research/statistics/cbe-exchange-rates"
OUT = "rates.json"
UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0 Safari/537.36")

# the page names currencies; the app speaks ISO codes
NAMES = {
    "US Dollar": "USD",
    "Euro": "EUR",
    "Pound Sterling": "GBP",
    "Saudi Riyal": "SAR",
    "UAE Dirham": "AED",
}
# the app only uses these; the file carries nothing else
WANTED = ["USD", "EUR", "GBP", "SAR", "AED"]


def fail(msg):
    print("FAILED: " + msg, file=sys.stderr)
    sys.exit(1)


def text(cell):
    return " ".join(re.sub(r"<[^>]+>", " ", cell).split())


def main():
    req = urllib.request.Request(PAGE, headers={"User-Agent": UA, "Accept-Language": "en"})
    try:
        with urllib.request.urlopen(req, timeout=45) as r:
            raw = r.read()
            if r.status != 200:
                fail("page answered %s" % r.status)
    except Exception as e:
        fail("could not fetch the page: %s" % e)

    html = raw.decode("utf-8", "replace")

    m = re.search(r"Rates for Date:\s*([0-9]{1,2})/([0-9]{1,2})/([0-9]{4})", html)
    if not m:
        fail("the rates date is not on the page")
    d, mo, y = (int(x) for x in m.groups())
    try:
        taken = date(y, mo, d)
    except ValueError:
        fail("the rates date does not make a real date: %s/%s/%s" % (d, mo, y))

    body_at = html.find("<tbody")
    end_at = html.find("</tbody>")
    if body_at < 0 or end_at < body_at:
        fail("the rates table is not on the page")
    body = html[body_at:end_at]

    rates = {}
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", body, re.S):
        cells = [text(c) for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)]
        if len(cells) < 3:
            continue
        name = cells[0]
        code = NAMES.get(name)
        if not code:
            continue
        try:
            buy = float(cells[1].replace(",", ""))
            sell = float(cells[2].replace(",", ""))
        except ValueError:
            fail("row %r does not hold two numbers: %r" % (name, cells[1:3]))
        rates[code] = {"buy": round(buy, 4), "sell": round(sell, 4)}

    missing = [c for c in WANTED if c not in rates]
    if missing:
        fail("the page did not give a rate for: " + ", ".join(missing))

    for code, v in rates.items():
        if not (0 < v["buy"] <= v["sell"] < 1000):
            fail("%s looks wrong: buy %s sell %s" % (code, v["buy"], v["sell"]))
        if v["sell"] / v["buy"] > 1.05:
            fail("%s buy and sell are too far apart to be one rate" % code)

    today = datetime.now(timezone.utc).date()
    stale = (today - taken).days > 4
    payload = {
        "ok": True,
        "date": taken.isoformat(),
        "taken_on": taken.isoformat(),
        "fetched_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "stale": bool(stale),
        "source": "CBE",
        "rates": {c: rates[c] for c in WANTED},
    }

    # only a real change is written: the same numbers on the same date leave the
    # file, and its fetched_at, exactly as they were, so nothing is committed
    try:
        old = json.load(open(OUT, encoding="utf-8"))
    except Exception:
        old = None
    if isinstance(old, dict) and old.get("date") == payload["date"] \
            and old.get("rates") == payload["rates"] and bool(old.get("stale")) == payload["stale"]:
        print("unchanged: %s, USD sell %s" % (payload["date"], payload["rates"]["USD"]["sell"]))
        return
    out = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), sort_keys=False) + "\n"
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(out)
    print("wrote %s: date %s, USD buy %s sell %s, %d bytes" %
          (OUT, payload["date"], payload["rates"]["USD"]["buy"],
           payload["rates"]["USD"]["sell"], len(out)))


if __name__ == "__main__":
    main()
