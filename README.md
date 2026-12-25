# World Clock Map

A full-screen live world clock and map. The site is static: after a production build, `dist/` can be hosted on GitHub Pages or any other static file host. No backend and no API keys are required.

The published site is available at [https://balaganboss.github.io/world-clock-map/](https://balaganboss.github.io/world-clock-map/). Relative asset paths (`base: "./"`) also work on a custom domain.

## Features

- Equirectangular world map with a real-time day/night terminator, twilight band, night-side city lights, and a live subsolar marker
- Smooth zoom and pan from a clean 2:1 overview down to street-level imagery
- Longitude / UTC hour bar, UTC and local clocks, and editable city clocks saved in the browser
- City search, Sun and Moon markers, and sunrise/sunset for the primary city
- TV / wall-display mode and fullscreen

### Live layers

- Day / night terminator
- USGS earthquakes
- ISS tracker and orbit
- Hurricanes and tropical storms
- RainViewer weather radar loop
- Live clouds from NASA GIBS
- NWS severe weather alerts
- SpaceX launches
- Borders and labels
- Sun and Moon
- Aurora and Kp
- Active wildfires
- Live aircraft when zoomed in
- Rivers, major lakes, and US flood gauges
- Ocean currents

### Ham / DX tools

- Optional home-station pin with editable callsign and coordinates, saved in the browser
- Maidenhead grid squares
- DX greyline along the solar terminator
- ISS radio footprint and in-range alert for the saved QTH
- Short-path and long-path DX bearings and distances
- Compact NOAA SWPC Solar / HF readout with SFI, Kp, R/S/G scales, and day/night band estimates

## Develop

```bash
npm install
npm run dev
```

## Production build

```bash
npm install
npm run build
```

The compiled site is written to `dist/`. Preview it locally with:

```bash
npm run preview
```

## GitHub Pages

This repository deploys with GitHub Actions. On every push to `main`, and whenever the workflow is run manually, `.github/workflows/deploy.yml` installs dependencies, builds the site, and publishes `dist/` to GitHub Pages.

In the repository settings, set **Pages → Build and deployment → Source** to **GitHub Actions**.

## Data sources

| Layer | Source |
| --- | --- |
| Day / night | Local solar-position calculation |
| Earthquakes | USGS GeoJSON feeds |
| ISS | CelesTrak TLE with WhereTheISS.at fallback |
| Tropical cyclones | NASA EONET and NOAA |
| Radar | RainViewer |
| Severe weather | NWS Alerts |
| SpaceX launches | Launch Library 2 |
| Overview maps | NASA Blue Marble and Black Marble |
| Zoom imagery, borders, roads | Esri |
| Live clouds and city lights | NASA GIBS |
| Aurora, Kp, solar flux, R/S/G | NOAA SWPC |
| Wildfires | NASA EONET |
| Aircraft | OpenSky Network |
| Place search | Open-Meteo and Wikipedia |
| Rivers and lakes | Natural Earth |
| US flood gauges | NOAA NWPS |
| Ham / DX | Local Maidenhead, greyline, geodesic paths, and ISS radio horizon |
| Ocean currents | Simplified major warm and cold surface currents |

Live feeds refresh on their own timers and fail independently, so a slow or offline upstream does not take down the map.
