#!/usr/bin/env bash
# Baut die Projektseite für GitHub Pages nach _site/.
# Die Bilder liegen nur einmal im Repo (docs/mockups, assets/logo) und werden hier dazukopiert.
set -euo pipefail
cd "$(dirname "$0")/.."

rm -rf _site
mkdir -p _site/img
cp -R site/. _site/
cp docs/mockups/*.png _site/img/
cp assets/logo/playwerk-mark-dark-bg.svg assets/logo/playwerk-icon-small.svg _site/img/
# Kein Jekyll: sonst würde {{ … }} im Text als Liquid-Vorlage gelesen.
touch _site/.nojekyll

echo "Seite gebaut: _site/index.html"
