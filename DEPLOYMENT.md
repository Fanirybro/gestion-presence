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

### Borne faciale : challenge actif avec MediaPipe

Déployer le microservice Python avant le backend Express et le frontend React.
Docker installe les dépendances et télécharge le modèle officiel Face Landmarker
(version 1) avec vérification SHA-256. Hors Docker, avec Python 3.11 ou 3.12 :

```bash
cd python-service
python -m pip install -r requirements.txt
python prepare_mediapipe.py
python -m uvicorn main:app --host 0.0.0.0 --port 8000 --workers 1
```

Dans un environnement virtuel existant avec `opencv-python-headless`, désinstaller
ce paquet avant d’installer `opencv-contrib-python` (les deux fournissent `cv2`).
Au démarrage, YuNet, SFace et MediaPipe sont chargés une seule fois. Le modèle
Face Landmarker est stocké dans `models/face_landmarker.task`. Sur Render
(natif Python), le démarrage vérifie son empreinte et télécharge le bundle
si nécessaire, avant que le service accepte les requêtes. Le fichier
`python-service/.python-version` fixe la branche Python 3.12 pour éviter
les incompatibilités de roues binaires sur le runtime natif.
La réponse de `/health` doit contenir `liveness_model: MediaPipeFaceLandmarker`
et `deferred_challenge_ready: true`. Sur Render, lancer **un seul processus et une seule
instance** du microservice : les challenges expirent au bout de 25 secondes et
sont conservés en mémoire, sans nouvelle table SQL.

Configurer `PYTHON_SERVICE_URL` sur l’API de prévisualisation et vérifier que
`VITE_API_URL` ne pointe pas vers l’ancienne API. Les endpoints Python
`/challenge/reserve` et `/challenge/complete` sont appelés par Express, et ce dernier
signe le jeton de challenge avec le `SESSION_SECRET` existant et le lie à la
session de borne. Un redémarrage de Python invalide les challenges en cours.
L’enregistrement du pointage reste transactionnel et soumis aux permissions,
créneaux et versions des profils.

Parcours : après trois secondes de cadrage, la photo frontale reste dans la
mémoire du navigateur. Seule son empreinte SHA-256 est envoyée au serveur pour
réserver la consigne aléatoire gauche/droite. Après douze captures sur environ
2,75 secondes, la photo frontale et la séquence sont envoyées ensemble. Python
vérifie l’empreinte, puis lance YuNet/SFace et MediaPipe dans deux tâches
parallèles à nombre de threads limité ; les deux contrôles doivent réussir.
Les anciennes routes `/challenge/start` et `/challenge/finish` restent
compatibles pendant le déploiement. L’utilisateur maintient légèrement la
rotation jusqu’à la fin. L’angle initial doit être proche de zéro et la
rotation relative doit atteindre environ 22 degrés sur deux images distinctes.
Aucune nouvelle comparaison SFace n’est effectuée lors du mouvement.

Vérifier sur la webcam réelle les deux directions (le retour vidéo est en
miroir, l’image transmise ne l’est pas), les seuils, l’ergonomie et les délais.
Le suivi de position n’authentifie pas l’identité des images de rotation ; la
méthode rejette les photos immobiles testées, mais ne garantit pas le rejet
de photos manipulées ou d’appels vidéo interactifs. L’ancienne route passive et le laboratoire
`/kiosk/test-vivacite` restent indépendants, à des fins de comparaison.
