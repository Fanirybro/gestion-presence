# Déploiement Vercel (Frontend & Backend réunis)

Ce projet est configuré pour se déployer en un **projet unique sur Vercel** hébergeant à la fois :
1. Le **Frontend Vite (React SPA)** servi à la racine (`/`).
2. Le **Backend Express** exécuté sous forme de Serverless Function Vercel sous `/api/*` via le point d'entrée `api/index.js`.

---

## 1. Architecture et Fichiers de Configuration

- **`vercel.json`** :
  - `installCommand` : installe les dépendances du frontend et du backend (`npm --prefix frontend ci && npm --prefix backend ci`).
  - `buildCommand` : compile le frontend Vite (`npm --prefix frontend run build`).
  - `outputDirectory` : définit `frontend/dist` comme répertoire statique.
  - `functions` : configure `api/index.js` avec `backend/**` et un `maxDuration` adapté.
  - `rewrites` :
    - Route toutes les requêtes `/api/:path*` vers la fonction Serverless `api/index.js`.
    - Route toutes les autres requêtes `/(.*)` vers `/index.html` (Single Page Application routing).
- **`package.json` (racine)** : déclare `"type": "module"` pour assurer la compatibilité ES Modules de la fonction Serverless.
- **`api/index.js`** : exporte l'application Express pour le runtime Node.js Vercel sans bloquer de port.
- **`.vercelignore`** : exclut les fichiers inutiles (`node_modules`, tests, `.env`, documentations).

---

## 2. Étapes de Déploiement

### Étape 1 : Importer le dépôt sur Vercel
1. Rendez-vous sur votre dashboard [Vercel](https://vercel.com).
2. Cliquez sur **Add New... → Project** et importez ce dépôt Git.
3. **Root Directory** : Laissez par défaut (`./`). Ne sélectionnez ni `frontend` ni `backend`.
4. **Framework Preset** : Sélectionnez **Other** (ou laissez Vercel le détecter automatiquement via `"framework": null` défini dans `vercel.json`). *Ne sélectionnez pas "Vite"* dans la liste principale, car Vite chercherait alors sa configuration à la racine au lieu du sous-dossier `frontend/`.
5. Vercel prendra automatiquement en compte les commandes `installCommand`, `buildCommand` et `outputDirectory` spécifiées dans `vercel.json`.

### Étape 2 : Configurer les Variables d'Environnement
Dans **Settings → Environment Variables**, renseignez ces variables pour les environnements **Production** et **Preview** :

| Variable | Exemple / Description |
| --- | --- |
| `DATABASE_URL` | URL PostgreSQL (ex: Supabase, Neon, Neon connection pooling / pgBouncer recommandé pour le serverless) |
| `SESSION_SECRET` | Secret aléatoire d'au moins 32 caractères pour signer les sessions express |
| `BADGE_SECRET` | Secret stable d'au moins 32 caractères pour signer les badges QR |
| `FRONTEND_URL` | URL exacte du projet déployé (ex: `https://mon-projet.vercel.app`) |
| `TRUST_PROXY_HOPS` | `1` (pour faire confiance au proxy inverse de Vercel et valider les cookies `secure: true`) |
| `NODE_ENV` | `production` |

> **Astuce pour générer les secrets :**
> ```sh
> node -e "console.log(crypto.randomBytes(32).toString('hex'))"
> ```

### Étape 3 : Lancer le Déploiement
Cliquez sur **Deploy**. Vercel va :
1. Installer les modules pour `frontend` et `backend`.
2. Compiler le frontend avec Vite vers `frontend/dist`.
3. Packager la fonction Serverless Express `api/index.js`.

---

## 3. Migrations de la Base de Données

Les fonctions Serverless sont sans état (*stateless*). Les sessions et les données sont persistées dans PostgreSQL.
Avant la première utilisation, exécutez les migrations depuis une machine locale ou une console ayant accès à votre base :

```sh
cd backend
node migrate.js --horaires-creneaux
node migrate.js --pointages-organisation
node migrate.js --absences-organisation
node migrate.js --remove-matricule
```

### Borne expérimentale MiniFASNetV1SE

Déployer le service Python de cette branche avant de tester la borne. Docker
exécute `python prepare_v1se.py` au build. Hors Docker, exécuter cette commande
dans `python-service` avant de démarrer Uvicorn. Le script vérifie le SHA-384
de [l’export ONNX Apache 2.0](https://github.com/QingHeYang/Silent-Face-Anti-Spoofing-onnx/tree/584d4421d7ac42c59e640796f46e886b0095367a).
Configurer `PYTHON_SERVICE_URL` sur l’API de prévisualisation et vérifier que
`VITE_API_URL` ne pointe pas vers l’ancienne API. Le déploiement Vercel seul
ne met pas à jour Python. Les anciennes bornes peuvent continuer à utiliser
`/verify` pendant la transition.

Sur `/kiosk`, le serveur appelle `/verify-passive` avec trois captures JPEG.
Chaque image doit atteindre 0,80 pour la classe réelle et conserver la même
identité. La mention « Photo ou vidéo suspectée » est réservée à trois scores
inférieurs ou égaux à 0,20. Elle ne permet pas d’identifier un appareil. Les captures figées sont refusées. La colonne obligatoire
`sens_rotation` conserve une valeur de compatibilité ignorée. Aucun changement
SQL. La page `/kiosk/test-vivacite` reste indépendante, avec ses propres
seuils et son détecteur local.

Avant la production, mesurer les faux rejets et les fausses acceptations sur
les appareils cibles. Le jeton à usage unique ne certifie pas l’origine des
images. Une vidéo rejouée peut être acceptée.
