#!/bin/zsh
# Double-click to start Learning System and open it in your browser.
cd "$(dirname "$0")"
[ -d node_modules ] || npm install
(sleep 4 && open http://localhost:4318) &
npm start
