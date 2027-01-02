import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

async function prepare(page: Page, permissions: Record<string, boolean>, divisions = ["4"], role = "ADMIN") {
  const user = {
    id: "1", organisation_id: "7", nom: "Responsable", prenom: "Alice", email: "alice@example.com",
    role, actif: true, permissions, managed_division_ids: divisions,
  };
  const organisation = { id: "7", nom: "Équipe", fuseau_horaire: "Indian/Antananarivo", pointage_qr: true, pointage_facial: true };
  const agent = {
    id: "2", nom: "Rakoto", prenom: "Jean", division_id: "4", division_nom: "Administration",
    poste: "Assistant", actif: true, date_naissance: "1990-01-01", created_at: "2026-10-08T08:00:00Z",
  };
  const paths: string[] = [];
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    paths.push(path);
    let json: unknown;
    switch (path) {
      case "/api/auth/me": json = { user }; break;
      case "/api/organisations/me": json = { organisation }; break;
      case "/api/parametres": json = { organisation, horaires: [] }; break;
      case "/api/divisions": json = { divisions: divisions.map(id => ({ id, nom: "Administration", actif: true })) }; break;
      case "/api/personnels": json = { personnel: [agent] }; break;
      case "/api/personnels/annuaire": json = { personnel: [{ id: agent.id, nom: agent.nom, prenom: agent.prenom, division_id: "4", actif: true, poste: agent.poste }] }; break;
      case "/api/badges/prepare":
        json = { badges: [{ id: "3", personnel_id: agent.id, token: `presence:v1:3:${"a".repeat(64)}` }] };
        break;
      default: await route.fulfill({ status: 404 }); return;
    }
    await route.fulfill({ json });
  });
  return paths;
}

test("le personnel en lecture seule masque la gestion, les badges et l’enrôlement", async ({ page }) => {
  const paths = await prepare(page, { agents: true });
  await page.goto("/agents");
  await expect(page.getByRole("heading", { name: "Personnel", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Nouvel agent", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Imprimer les badges" })).toHaveCount(0);
  await page.getByRole("button", { name: "Actions pour Rakoto Jean" }).click();
  await expect(page.getByText("Fiche détaillée")).toBeVisible();
  await expect(page.getByText("Modifier l'agent")).toHaveCount(0);
  await expect(page.getByText("Enrôler le visage")).toHaveCount(0);
  await page.getByText("Fiche détaillée").click();
  await expect(page.getByText("Générer le Badge")).toHaveCount(0);
  expect(paths.some(path => path.startsWith("/api/badges"))).toBe(false);
  await page.goto("/agents/new");
  await expect(page.getByRole("heading", { name: "Accès restreint" })).toBeVisible();
});

test("un responsable autorisé prépare et imprime les badges dans les deux formats", async ({ page }) => {
  const paths = await prepare(page, { agents_badges: true });
  await page.addInitScript(() => {
    window.print = () => {
      const format = document.querySelector("[aria-label='Planche de badges']")?.getAttribute("data-badge-format") ?? "";
      document.body.dataset.printedFormat = format;
    };
  });
  await page.goto("/agents/badges");
  await expect(page.getByRole("heading", { name: "Imprimer les badges" })).toBeVisible();
  await expect(page.getByLabel("Planche de badges").locator("img").first()).toBeVisible();
  expect(paths).toContain("/api/personnels/annuaire");
  expect(paths).not.toContain("/api/personnels");
  expect(paths.filter(path => path === "/api/badges/prepare")).toHaveLength(1);
  for (const [label, format] of [[/86.*54 mm/, "cr80"], [/A6.*105.*148 mm/, "a6"]] as const) {
    await page.getByText("Imprimer les 1 badges", { exact: true }).click();
    await page.getByRole("button", { name: label }).click();
    await expect(page.locator("body")).toHaveAttribute("data-printed-format", format);
  }
});

test("un compte sans division ne charge aucune fiche de personnel", async ({ page }) => {
  const paths = await prepare(page, { agents: true, agents_badges: true }, []);
  await page.goto("/agents");
  await expect(page.getByRole("heading", { name: "Accès restreint" })).toBeVisible();
  expect(paths).not.toContain("/api/personnels");
  expect(paths).not.toContain("/api/personnels/annuaire");
});


test("les dérogations individuelles conservent l’héritage des autres droits", async ({ page }) => {
  await prepare(page, {}, [], "COORDINATOR");
  let overrides = { agents_badges: false } as Record<string, boolean>;
  await page.route("**/api/roles", route => route.fulfill({ json: {
    roles: [{ id: "6", code: "ADMIN", nom: "Responsable", permissions: { agents: true, agents_manage: false, agents_badges: true } }],
  } }));
  await page.route("**/api/users", route => route.fulfill({ json: {
    users: [{ id: "2", nom: "Rakoto", prenom: "Jean", email: "jean@example.com", role: "ADMIN", actif: true, permissions: overrides }],
  } }));
  await page.route("**/api/users/2/permissions", route => {
    overrides = route.request().postDataJSON().permissions;
    return route.fulfill({ json: { success: true } });
  });
  await page.goto("/users");
  await page.getByRole("button", { name: /Actions pour Jean Rakoto/ }).click();
  await page.getByText("Privilèges d'accès", { exact: true }).click();
  await page.getByRole("button", { name: /Ressources Humaines & Personnel/ }).click();
  const inherited = page.getByLabel("Répertoire du Personnel");
  const manage = page.getByLabel("Gestion des Employés");
  const badges = page.getByLabel("Badges & QR Codes");
  await expect(inherited).toHaveValue("");
  await expect(inherited.locator("option:checked")).toHaveText("Rôle (actif)");
  await expect(manage.locator("option:checked")).toHaveText("Rôle (inactif)");
  await expect(badges).toHaveValue("false");
  await manage.selectOption("true");
  await badges.selectOption("");
  await page.getByRole("button", { name: "Enregistrer les autorisations" }).click();
  await expect(page.getByText("Autorisations d'accès enregistrées avec succès.")).toBeVisible();
  expect(overrides).toEqual({ agents_manage: true });
});

test("le test de vivacité exige la permission de borne", async ({ page }) => {
  await prepare(page, { agents: true });
  await page.goto("/kiosk/test-vivacite");
  await expect(page).toHaveURL(/\/403$/);
});

test("le laboratoire de vivacité attend un démarrage explicite", async ({ page }) => {
  const paths = await prepare(page, { kiosk: true });
  await page.goto("/kiosk/test-vivacite");
  await expect(page.getByRole("button", { name: "Démarrer le test" })).toBeVisible();
  for (const name of ["Anti-Spoof-MN3", "MiniFASNetV2", "MiniFASNetV1SE"]) {
    await expect(page.locator(`output[aria-label="${name}"]`)).toHaveText("—");
  }
  expect(paths.some(path => path.includes("/face-recognition/"))).toBe(false);
});

test("le laboratoire garde la caméra et les commandes visibles en portrait et paysage", async ({ page }) => {
  await prepare(page, { kiosk: true });
  await page.setViewportSize({width:390,height:844});
  await page.goto("/kiosk/test-vivacite");
  const button = page.getByRole("button", { name: "Démarrer le test" });
  await expect(button).toBeVisible();
  await page.waitForTimeout(700);
  for (const [width,height] of [[390,844],[320,568],[844,390],[667,375]]) {
    await page.setViewportSize({width,height});
    await expect(button).toBeInViewport({ratio:0.99});
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const video = await page.locator(".mn3-stage video").boundingBox();
    expect(await page.locator(".mn3-stage canvas").boundingBox()).toEqual(video);
  }
});

for (const direction of ["left", "right"] as const) {
test(`borne : recentrage, trois secondes, challenge ${direction} puis caméra masquée jusqu'au résultat`, async ({ page }) => {
  await prepare(page, { kiosk: true });
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 480;
      const context = canvas.getContext("2d")!;
      setInterval(() => context.fillRect(0, 0, 640, 480), 50);
      return canvas.captureStream(20);
    };
  });
  await page.route("**/faceDetector.js*", route => route.fulfill({
    contentType: "application/javascript",
    body: `export async function loadFaceDetectionModels(){}
      export async function detectSingleFace(){return document.body.dataset.centered === "yes" ? {} : null}
      export function checkFaceAlignment(){return {isCentered:true,message:"Centré"}}`,
  }));
  let starts = 0;
  let committedDigest = "";
  let calls = 0;
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  await page.route("**/face-recognition/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (!path.includes("/api/")) return route.fallback();
    if (path.endsWith("/challenge")) {
      starts++;
      expect(Object.keys(route.request().postDataJSON())).toEqual(["imageDigest"]);
      committedDigest = route.request().postDataJSON().imageDigest;
      expect(committedDigest).toMatch(/^[a-f0-9]{64}$/);
      return route.fulfill({json:{challengeRequired:true, challengeToken:"signed-test-token", direction}});
    }
    if (path.endsWith("/check-in")) {
      calls++;
      expect(Object.keys(route.request().postDataJSON()).sort()).toEqual(["challengeToken", "frames", "image"]);
      expect(route.request().postDataJSON().challengeToken).toBe("signed-test-token");
      expect(route.request().postDataJSON().frames).toHaveLength(12);
      const { image } = route.request().postDataJSON();
      expect(image).toMatch(/^data:image\/jpeg;base64,/);
      expect(createHash("sha256").update(image).digest("hex")).toBe(committedDigest);
      await pending;
      return route.fulfill({json:{match:false, livenessRejected:true, message:"Image figée."}});
    }
    return route.fulfill({json:{ attendances:[], pythonService:{online:true,challengeReady:true,deferredChallengeReady:true}}});
  });
  await page.goto("/kiosk");
  const timer = page.getByRole("timer");
  const video = page.locator(".face-camera-viewport video");
  await expect(video).toBeVisible();
  const center = (value:string) => page.evaluate(v => {document.body.dataset.centered = v},value);
  await center("yes");
  await expect(timer).toHaveText("3");
  await expect(timer).toHaveText("2");
  await center("no");
  await expect(timer).toHaveCount(0);
  expect(calls).toBe(0);
  expect(starts).toBe(0);
  await center("yes");
  await expect(timer).toHaveText("3");
  await expect(timer).toHaveText("2");
  await expect(timer).toHaveText("1");
  await expect(video).toBeVisible();
  await expect(page.locator(".face-rotation-prompt")).toContainText(direction === "left" ? "gauche" : "droite");
  const cue = page.locator(`.face-turn-cue.${direction}`);
  await expect(cue).toBeVisible();
  await expect(cue.locator(".face-turn-demo")).toBeVisible();
  await expect(cue.locator(".face-turn-arrow")).toHaveClass(new RegExp(`lucide-arrow-${direction}`));
  const [cueBox, faceBox] = await Promise.all([cue.boundingBox(), page.locator(".face-reticle.turning").boundingBox()]);
  expect(cueBox).not.toBeNull();
  expect(faceBox).not.toBeNull();
  if (direction === "left") expect(cueBox!.x + cueBox!.width).toBeLessThanOrEqual(faceBox!.x);
  else expect(cueBox!.x).toBeGreaterThanOrEqual(faceBox!.x + faceBox!.width);
  await expect(page.getByRole("progressbar", { name: "Progression de la capture de rotation" })).toBeVisible();
  await expect(video).toBeVisible();
  expect(calls).toBe(0);
  await expect(page.locator(".face-verifying")).toBeVisible();
  await expect(cue).toHaveCount(0);
  await expect(video).toBeHidden();
  await expect.poll(() => calls).toBe(1);
  await center("no");
  finish();
  await expect(page.locator(".kiosk-camera-modal")).toBeVisible();
  await expect(video).toBeHidden();
  await expect(video).toBeVisible({timeout:10000});
  expect(calls).toBe(1);
  expect(starts).toBe(1);
});
}
