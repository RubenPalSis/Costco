import { expect, test } from "@playwright/test";

const station = {
  slug: "getafe",
  name: "Costco Getafe",
  city: "Getafe",
  province: "Madrid",
  region: "Comunidad de Madrid",
  address: "Calle Agustín de Betancourt, 17",
  hours: "L-D: 06:00-23:00",
  latitude: 40.283111,
  longitude: -3.686667,
};
const price = {
  station: "getafe",
  fuel: "gas95",
  source: "telegram",
  price: 1200,
  previous: 1300,
  variation: -100,
  event: "1",
  published_at: "2026-11-24T09:10:02Z",
  source_url: "https://t.me/s/costco_gasolineras",
};
test.beforeEach(async ({ page }) => {
  await page.route("https://fonts.googleapis.com/**", (route) => route.abort());
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const payload = path.endsWith("/stations")
      ? { data: [station] }
      : path.endsWith("/prices") || path.endsWith("/history")
        ? { data: [price] }
        : path.endsWith("/status")
          ? {
              data: [],
              telegramEnabled: true,
              officialEnabled: false,
              pushKey: null,
            }
          : { data: [] };
    await route.fulfill({ json: payload });
  });
});
test("consulta precios y conserva favoritos al navegar", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Precios por estación", level: 1 }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Guardar en favoritos" }).click();
  await page.goto("/favoritos");
  await expect(
    page.getByRole("button", { name: "Quitar de favoritos" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Costco Getafe" }).click();
  await expect(page.getByRole("combobox", { name: "Gasolinera" })).toHaveValue(
    "getafe",
  );
  await expect(
    page.getByRole("button", { name: "Descargar CSV" }),
  ).toBeVisible();
});
test("calcula ahorro con cuota y desplazamiento", async ({ page }) => {
  await page.goto("/calculadora");
  await expect(page.getByText("Precio de socios")).toBeVisible();
  await page
    .getByRole("spinbutton", { name: "Otra gasolinera (€/L)" })
    .fill("1.5");
  await page
    .getByRole("spinbutton", { name: "Km extra de ida y vuelta" })
    .fill("20");
  await page.getByRole("spinbutton", { name: "Cuota anual (€)" }).fill("36");
  await expect(page.getByText("289,44")).toBeVisible();
});

test("la portada prescinde del bloque promocional y de los apartados retirados", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Precios por estación", level: 1 }),
  ).toBeVisible();
  const card = page.getByRole("article").filter({ hasText: "Costco Getafe" });
  await expect(card.getByText("1,200")).toBeVisible();
  await expect(
    card.getByRole("link", { name: "Ver histórico" }),
  ).toHaveAttribute("href", "/historico?station=getafe");
  await expect(page.locator(".hero")).toHaveCount(0);
  const nav = page.getByRole("navigation", { name: "Principal" });
  for (const label of ["Gasolineras", "Mapa", "Comparador", "Alertas"])
    await expect(
      nav.getByRole("link", { name: label, exact: true }),
    ).toHaveCount(0);
  await expect(
    page.getByRole("combobox", { name: "Comparar con" }),
  ).toHaveCount(0);
});
test("el service worker muestra la página sin conexión", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(() =>
      page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
    )
    .toBeTruthy();
  await context.setOffline(true);
  await page.goto("/calculadora");
  await expect(
    page.getByRole("heading", { name: "Estás sin conexión" }),
  ).toBeVisible();
});

test("consulta la media de la estación seleccionada y descarga CSV", async ({
  page,
}) => {
  await page.route("**/api/v1/stations", (route) =>
    route.fulfill({
      json: {
        data: [
          station,
          { ...station, slug: "las-rozas", name: "Costco Las Rozas" },
        ],
      },
    }),
  );
  await page.route("**/api/v1/prices/history?**", (route) => {
    const compared = new URL(route.request().url()).searchParams.get("station");
    const value = compared === "getafe" ? 1200 : 1300;
    return route.fulfill({
      json: {
        data: [{ ...price, station: compared, price: value }],
        since: "2026-11-23T00:00:00.000Z",
        until: "2026-11-25T00:00:00.000Z",
        summary: {
          average: value,
          minimum: value,
          maximum: value,
          baseline: value,
        },
      },
    });
  });
  await page.goto("/historico?station=getafe");
  await expect(page.getByText("Media ponderada · Costco Getafe")).toBeVisible();
  await page
    .getByRole("combobox", { name: "Gasolinera" })
    .selectOption("las-rozas");
  await expect(
    page.getByText("Media ponderada · Costco Las Rozas"),
  ).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar CSV" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("historico-las-rozas.csv");
});

test("el aviso de independencia es visible en portada y aviso legal", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("complementary", { name: "Proyecto independiente" }),
  ).toContainText("no trabaja para Costco");
  await page.goto("/aviso-legal");
  await expect(page.getByText(/creado por iniciativa propia/)).toBeVisible();
  await expect(page.getByText(/ni respaldado por Costco/)).toBeVisible();
});

test("paginas de hasta diez cambios y vuelve a la primera al filtrar", async ({
  page,
}) => {
  await page.route("**/api/v1/prices/history?**", (route) =>
    route.fulfill({
      json: {
        data: Array.from({ length: 23 }, (_, i) => ({
          ...price,
          event: String(i),
          price: 1200 + i,
          published_at: new Date(Date.UTC(2026, 10, 24 - i, 9)).toISOString(),
        })),
        summary: {
          changes: 23,
          average: 1200,
          minimum: 1200,
          maximum: 1222,
          baseline: null,
        },
      },
    }),
  );
  await page.goto("/historico");
  const rows = page.locator("tbody tr");
  await expect(rows).toHaveCount(10);
  const pagination = page.getByRole("navigation", {
    name: "Paginación del histórico",
  });
  await expect(pagination.getByText("Página 1 de 3")).toBeVisible();
  await expect(
    pagination.getByRole("button", { name: "Anterior" }),
  ).toBeDisabled();
  await pagination.getByRole("button", { name: "Siguiente" }).click();
  await expect(rows).toHaveCount(10);
  await expect(pagination.getByText("Página 2 de 3")).toBeVisible();
  await pagination.getByRole("button", { name: "Siguiente" }).click();
  await expect(rows).toHaveCount(3);
  await expect(
    pagination.getByRole("button", { name: "Siguiente" }),
  ).toBeDisabled();
  await page.getByRole("combobox", { name: "Periodo" }).selectOption("30");
  await expect(pagination.getByText("Página 1 de 3")).toBeVisible();
  await expect(rows).toHaveCount(10);
  await expect(
    page.getByRole("contentinfo").getByRole("link", { name: "zetaweb.es" }),
  ).toHaveAttribute("href", "https://zetaweb.es/");
});

test("una visita comprueba los precios y otra recibe el cambio sin recargar", async ({ page, browser }) => {
  const otherContext = await browser.newContext({ serviceWorkers: "block" });
  try {
    const observer = await otherContext.newPage();
    let revision = "before";
    let amount = 1200;
    for (const visitor of [page, observer]) {
      await visitor.route("**/api/v1/stations*", (route) =>
        route.fulfill({ json: { data: [station] } }));
      await visitor.route("**/api/v1/prices", (route) =>
        route.fulfill({ json: { data: [{ ...price, price: amount }] } }));
      await visitor.route("**/api/v1/prices/revision", (route) =>
        route.fulfill({ json: { data: { revision, checkedAt: null } } }));
    }
    await page.route("**/api/v1/prices/refresh", (route) => {
      expect(route.request().method()).toBe("POST");
      revision = "after";
      amount = 1299;
      return route.fulfill({ json: { data: { status: "updated", revision, checkedAt: null } } });
    });
    await observer.clock.install();
    await Promise.all([page.goto("/"), observer.goto("http://127.0.0.1:4173/")]);
    for (const visitor of [page, observer])
      await expect(visitor.getByRole("article").getByText("1,200")).toBeVisible();

    await page.getByRole("button", { name: "Actualizar precios" }).click();
    await expect(page.getByText("Precios actualizados para todos.")).toBeVisible();
    await expect(page.getByRole("article").getByText("1,299")).toBeVisible();
    await observer.clock.runFor(45000);
    await expect(observer.getByRole("article").getByText("1,299")).toBeVisible();
  } finally {
    await otherContext.close();
  }
});
