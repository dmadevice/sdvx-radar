# SDVX Radar Generator

Open a VOX, KSH or KSON chart to estimate its six radar values. Charts stay in
your browser. Click the filename to switch charts, save a PNG, or copy the
scores. Turn off **Clamp values** to see scores above 200.

## Development

Use Node.js 22 and npm. Edit the source in `web/`, then build from the project root.

```sh
npm ci --ignore-scripts
npm run build
```

Open `_pages/index.html` to preview the site. The build also creates an offline
copy in `dist/sdvx-radar.html` and a site archive in `dist/sdvx-radar-pages.zip`.

## Publishing

Choose **GitHub Actions** in **Settings > Pages**. Push to `main` or run
**Deploy SDVX Radar Generator** manually. Only the contents of `_pages/` are deployed.

## License

The code is available under the [MIT License](LICENSE).
The bundled fonts have their own [license and credits](web/FONTS-LICENSE.txt).
