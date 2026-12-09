/**
 * Seed do piloto pet shop — dados de exemplo em PT-BR, sem dado real.
 *
 * Profissionais, serviços com preço por porte, produtos e pacotes de
 * banho. O seed só insere quando a tabela está vazia no D1 inteiro
 * (piloto) ou quando o tenant novo não tem profissionais (seedTenant,
 * cadastro). Sample data must never fail a request; retry on the next one.
 */
import { get, query, run } from "./db.ts";

/** [id, name, email, title, color, comissao_percent] */
const PROFISSIONAIS: ReadonlyArray<readonly [number, string, string, string, string, number]> = [
  [1, "Marina Oliveira", "", "Banhista", "#12663D", 30],
  [2, "Pedro Almeida", "", "Tosador", "#0D4F2F", 30],
  [3, "Juliana Costa", "", "Banhista e tosadora", "#78440A", 25],
];

/** [id, name, description, duration, preco_p, preco_m, preco_g, capacidade, color, category] */
const SERVICOS: ReadonlyArray<readonly [number, string, string, number, number, number, number, number, string, string]> = [
  [1, "Banho", "Banho completo com secagem. Preço conforme o porte.", 45, 45, 60, 80, 1, "#12663D", "banho"],
  [2, "Tosa", "Tosa higiênica ou estética, conforme a raça.", 60, 70, 90, 120, 1, "#0D4F2F", "tosa"],
  [3, "Banho e tosa", "Banho completo seguido de tosa.", 90, 110, 140, 180, 1, "#12663D", "banho"],
  [4, "Hidratação", "Máscara hidratante após o banho.", 30, 35, 35, 35, 1, "#57534C", "extra"],
  [5, "Corte de unha", "Corte e lixamento das unhas.", 15, 20, 20, 20, 1, "#78440A", "extra"],
];

/** [id, name, email, phone] */
const TUTORES: ReadonlyArray<readonly [number, string, string, string]> = [
  [1, "Ana Souza", "", "(81) 99911-2233"],
  [2, "Bruno Almeida", "", "(81) 98822-3344"],
  [3, "Carla Mendes", "", "(81) 97733-4455"],
  [4, "Diego Ferreira", "", "(81) 96644-5566"],
];

/** [id, tutor_id, name, especie, raca, porte, peso, observacoes] */
const PETS: ReadonlyArray<readonly [number, number, string, string, string, string, number, string]> = [
  [1, 1, "Thor", "cao", "Golden Retriever", "G", 28, "Medo de secador."],
  [2, 1, "Luna", "cao", "Shih Tzu", "P", 5.5, "Alérgica a shampoo com perfume."],
  [3, 2, "Mia", "gato", "Siamês", "P", 4, "Prefere ambiente calmo."],
  [4, 3, "Bob", "cao", "Bulldog Francês", "M", 12, "Ronca alto; cuidado com o calor."],
];

/** [id, pet_id, nome, aplicada_em, proxima_dose] */
const VACINAS: ReadonlyArray<readonly [number, number, string, string, string]> = [
  [1, 1, "V10", "2025-06-10", "2026-06-10"],
  [2, 1, "Antirrábica", "2025-07-01", "2026-07-01"],
  [3, 2, "V10", "2025-03-15", "2026-03-15"],
  [4, 3, "Tríplice felina", "2025-01-20", "2026-01-20"],
  [5, 4, "V10", "2024-11-05", "2025-11-05"],
];

/** [id, name, brand, category, price, cost, stock] */
const PRODUTOS: ReadonlyArray<readonly [number, string, string, string, number, number, number]> = [
  [1, "Ração Premium 1kg", "Pet Shop", "ração", 49.9, 28, 20],
  [2, "Petisco natural 200g", "Pet Shop", "petisco", 24.9, 12, 30],
  [3, "Brinquedo mordedor", "Pet Shop", "brinquedo", 19.9, 8, 25],
  [4, "Shampoo neutro 500ml", "Pet Shop", "higiene", 34.9, 16, 15],
];

/** [id, nome, banhos_inclusos, preco, validade_dias, ativo] */
const PACOTES: ReadonlyArray<readonly [number, string, number, number, number, number]> = [
  [1, "Pacote 4 banhos", 4, 160, 30, 1],
  [2, "Pacote 8 banhos", 8, 300, 45, 1],
  [3, "Pacote 12 banhos", 12, 420, 60, 1],
];

async function seedIfEmpty(
  table: string,
  cols: string[],
  rows: ReadonlyArray<readonly unknown[]>,
): Promise<void> {
  const row = await get<{ count: number }>(`SELECT COUNT(*) as count FROM ${table}`);
  if ((row?.count ?? 0) > 0) return;
  const placeholders = cols.map(() => "?").join(", ");
  for (const values of rows) {
    await run(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders})`, [...values]);
  }
}

export async function ensureSeeded(): Promise<void> {
  try {
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('booking_counter', '0')");
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('booking_prefix', 'AGD')");
    await seedIfEmpty("profissionais", ["id", "name", "email", "title", "color", "comissao_percent"], PROFISSIONAIS);
    await seedIfEmpty(
      "servicos",
      ["id", "name", "description", "duration", "preco_p", "preco_m", "preco_g", "capacidade", "color", "category"],
      SERVICOS,
    );
    await seedIfEmpty("tutores", ["id", "name", "email", "phone"], TUTORES);
    await seedIfEmpty(
      "pets",
      ["id", "tutor_id", "name", "especie", "raca", "porte", "peso", "observacoes"],
      PETS,
    );
    await seedIfEmpty("vacinas", ["id", "pet_id", "nome", "aplicada_em", "proxima_dose"], VACINAS);
    await seedIfEmpty("produtos", ["id", "name", "brand", "category", "price", "cost", "stock"], PRODUTOS);
    await seedIfEmpty("pacotes", ["id", "nome", "banhos_inclusos", "preco", "validade_dias", "ativo"], PACOTES);
  } catch {
    // Sample data must never fail a request; retry on the next one.
  }
}

/**
 * Seed de um tenant novo (cadastro): os mesmos profissionais, serviços,
 * produtos e pacotes de exemplo do piloto, com o tenant_id do novo tenant
 * e ids próprios (autoincremento). Idempotente: se o tenant já tem
 * profissionais, não faz nada.
 */
export async function seedTenant(tenant: string): Promise<void> {
  const existing = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM profissionais WHERE tenant_id = ?", [tenant],
  );
  if ((existing?.count ?? 0) > 0) return;
  for (const [, name, email, title, color, comissao] of PROFISSIONAIS) {
    await run(
      "INSERT INTO profissionais (tenant_id, name, email, title, color, comissao_percent) VALUES (?, ?, ?, ?, ?, ?)",
      [tenant, name, email, title, color, comissao],
    );
  }
  for (const [, name, description, duration, precoP, precoM, precoG, capacidade, color, category] of SERVICOS) {
    await run(
      "INSERT INTO servicos (tenant_id, name, description, duration, preco_p, preco_m, preco_g, capacidade, color, category) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [tenant, name, description, duration, precoP, precoM, precoG, capacidade, color, category],
    );
  }
  for (const [, name, brand, category, price, cost, stock] of PRODUTOS) {
    await run(
      "INSERT INTO produtos (tenant_id, name, brand, category, price, cost, stock) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [tenant, name, brand, category, price, cost, stock],
    );
  }
  for (const [, nome, banhosInclusos, preco, validadeDias, ativo] of PACOTES) {
    await run(
      "INSERT INTO pacotes (tenant_id, nome, banhos_inclusos, preco, validade_dias, ativo) VALUES (?, ?, ?, ?, ?, ?)",
      [tenant, nome, banhosInclusos, preco, validadeDias, ativo],
    );
  }
  await run(
    "INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES (?, '', '')",
    [tenant],
  );
}

export async function listProfissionais(tenant: string): Promise<unknown[]> {
  return query("SELECT * FROM profissionais WHERE tenant_id = ? ORDER BY name", [tenant]);
}

/** Preço do serviço conforme o porte do pet (P, M ou G). */
export function precoPorPorte(
  servico: { preco_p: number; preco_m: number; preco_g: number },
  porte: string,
): number {
  const p = (porte ?? "M").toUpperCase();
  if (p === "P") return servico.preco_p;
  if (p === "G") return servico.preco_g;
  return servico.preco_m;
}
