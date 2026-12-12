# initiative-list-site

Run backend:
cd ./backend && \
rm -f ./db/catalog.db ./db/catalog.db-wal ./db/catalog.db-shm && \
DB_PATH=./db/catalog.db npm run seed && \
DB_PATH=./db/catalog.db PORT=3001 npm start

(In a second terminal)
Run frontend:
cd frontend
npm install
npm start

Docker build:
docker build -t initiative-tracker .
docker run --rm -p 3000:3000 initiative-tracker

Reseeding in docker:
docker run --rm -it -e DB_PATH=/data/catalog.db -v "$(pwd)/data:/data" initiative-tracker sh
cd backend
npm run seed

To deploy to fly.io:
fly auth login
fly apps create initiative-tracker
fly volumes create data --region sin --size 1 --app initiative-tracker
fly deploy --app initiative-tracker --no-cache --ha=false 
fly open --app initiative-tracker
fly logs --app initiative-tracker

Reseed data:
fly ssh console --app initiative-tracker -C "cd /app/backend && DB_PATH=/data/catalog.db npm run seed"
