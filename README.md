# 🌍 Everywhere Finder

A free, installable web app for finding restaurants, cafes, ATMs, pharmacies, parks, and more nearby — built entirely on free, open data with no API keys, no tracking, and no fake ratings.

**[Live demo →](https://YOUR-USERNAME.github.io/everywhere-finder/)** *(update this link after deploying)*

## Features

- 🏷️ **12 place categories** — restaurants, cafes, fast food, bars & pubs, ATMs, pharmacies, gas stations, supermarkets, gyms, parks, hotels, hospitals — search several at once
- 🗺️ **Real interactive map** with marker clustering, category-colored pins, and satellite/street toggle
- 📍 **Geolocation** with a live "you are here" marker, or click anywhere on the map to search that spot
- 🧭 **Real walking routes** drawn on the map (distance + time), not just a straight-line guess
- 🔍 **Smart filtering** — cuisine, sort order, has-phone/has-website, adjustable search radius, saved presets
- 📊 **Honest analytics dashboard** — real open/closed breakdown, cuisine distribution, preference-based recommendations — no invented ratings
- ⭐ **Favorites** with personal notes, export to CSV, recently viewed history
- 🌙 **Dark mode**, full keyboard/screen-reader accessibility, mobile responsive
- 📲 **Installable PWA** — add to your home screen, opens like a native app
- 🔗 **Shareable links** to any place, including the category context

## Why no ratings or reviews?

Real-time ratings and reviews are proprietary data owned by Google, Yelp, etc. — there's no free, no-signup way to access them for a live product. Rather than fake it, this app leans into what's genuinely available for free: real location data, hours, amenities, and accessibility info from [OpenStreetMap](https://www.openstreetmap.org/), plus a "Search Reviews" link that sends you to Google for that information from the real source.

## Tech stack

- Vanilla JavaScript, HTML, CSS — no framework, no build step
- [Leaflet.js](https://leafletjs.com/) + [Leaflet.markercluster](https://github.com/Leaflet/Leaflet.markercluster) for the map
- [OpenStreetMap](https://www.openstreetmap.org/) tiles + [Overpass API](https://overpass-api.de/) for place data
- [Nominatim](https://nominatim.org/) for location search/autocomplete
- [OSRM](http://project-osrm.org/) for real walking route calculation
- A Service Worker + Web App Manifest for installability and basic offline support

## Running locally

No build tools needed — it's plain HTML/CSS/JS.

```bash
git clone https://github.com/YOUR-USERNAME/everywhere-finder.git
cd everywhere-finder
python -m http.server 5500
```

Then open `http://localhost:5500` in your browser.

## Deploying

This is a static site — works on [GitHub Pages](https://pages.github.com/), Netlify, Vercel, or any static host. For GitHub Pages: Settings → Pages → set the source branch to `main`, folder `/ (root)`.

## Known limitations

- Place data quality depends on OpenStreetMap coverage in your area — some fields (hours, phone, cuisine) may be missing for individual listings
- The free Overpass API mirrors can occasionally be slow or briefly unavailable under load; the app retries across three mirrors automatically
- Offline mode lets the app *open* without internet, but live search still needs a connection — it's not a fully offline dataset

## License

Personal / educational project. Map data © OpenStreetMap contributors, available under the [Open Database License](https://www.openstreetmap.org/copyright).
