"""Providers that can't be shipped (no official API or export, or terms that bar
automated access), and planned file providers. Each says why, with links, and
what would change it. No stub ever ships scraping code.
Researched 2026-12-14 from public pages; see the library design, section 3."""
from __future__ import annotations

from .base import Provider

STUBS = [
    Provider(id="garmin-export", name="Garmin account export", status="planned", auth="file",
             summary="Import the zip from Garmin's Data Management page (the recommended Garmin route).",
             reason="Planned. The export is official and self-serve, but its golf files (DI_CONNECT/DI-GOLF/"
                    "Golf-SCORECARD.json) have no published schema, and whether it carries shots and pins is "
                    "unverified until a real export is inspected.",
             links=("https://www.garmin.com/en-US/account/datamanagement/",),
             unblock="a real export confirming the format"),
    Provider(id="csv", name="CSV", status="planned", auth="file",
             summary="One row per hole (date, course, hole, par, strokes, putts, penalties), optionally shots.",
             reason="Planned. Until then, write a rounds file (provider 'rounds') or a golf.json.",
             unblock="the documented column set and its tests"),
    Provider(id="thegrint", name="The Grint", status="unavailable",
             reason="No public API or self-serve export found; its terms (section 8) ban data mining, robots and "
                    "reverse engineering.",
             links=("https://thegrint.com/about_us/terms_and_conditions",),
             unblock="an official API or export"),
    Provider(id="arccos", name="Arccos", status="unavailable",
             reason="Golf data is only in a partner-only API; its terms ban bots, scraping and reverse engineering. "
                    "No self-serve export found.",
             links=("https://www.arccosgolf.com/pages/terms-of-service",),
             unblock="an Arccos partner agreement or an official export"),
    Provider(id="18birdies", name="18Birdies", status="unavailable",
             reason="No API, and its help centre says playing data can't be exported.",
             links=("https://help.18birdies.com/article/643-can-i-export-18birdies-data-to-a-csv-or-excel-spreadsheet",),
             unblock="an official export"),
    Provider(id="ghin", name="GHIN (USGA)", status="unavailable",
             reason="Handicap data is only in a paid, US-only partner programme. Type your index and its history "
                    "into a rounds file instead.",
             links=("https://www.usga.org/content/usga/home-page/Handicap-ghin/ghin-terms-of-service.html",),
             unblock="a partner agreement"),
]
