/**
 * Endereço (slug) do pet shop: quando um slug está em uso e quando a loja
 * existe.
 *
 * Um slug está EM USO quando qualquer tabela do tenant tem linha para ele,
 * não só `tenants`. Pet shops criados antes do /comecar (setup de PIN
 * antigo, modo piloto) têm `owner_auth`, tutores e agenda sem linha em
 * `tenants`; olhar só `tenants` deixava um cadastro novo ficar com o token
 * deles, ou a troca de endereço apagar o acesso e juntar os dados.
 *
 * Também está em uso, para sempre, o endereço antigo de quem trocou
 * (`slugs_antigos`).
 *
 * A única linha que pode ficar "solta" sem ser de ninguém é a de
 * `tenant_plano` grátis (criada sob demanda pela leitura do plano). Ela
 * não conta como uso e é a única que a troca de endereço apaga.
 */
import { get } from "../db.ts";
import { DEFAULT_TENANT } from "./tenancy.ts";

/** Todas as tabelas com `tenant_id` (menos `tenants`): a troca de endereço move todas. */
export const TABELAS_DO_TENANT = [
  "tenant_contas", "owner_auth", "configuracoes", "profissionais", "folgas_profissional",
  "servicos", "tutores", "pets", "vacinas", "produtos", "pacotes", "pacotes_tutores",
  "assinaturas", "assinatura_pagamentos", "agendamentos", "agendamento_produtos",
  "lembretes_fila", "mensagens_agendadas", "mensagem_envios", "tenant_plano", "uso_mensal",
] as const;

/**
 * O slug tem dono? `aceitaPlanoSolto` = true deixa passar uma linha grátis
 * solta de `tenant_plano` (a troca de endereço apaga essa linha); false
 * conta qualquer linha como uso (cadastro, que só escolhe outro slug).
 */
export async function slugEmUso(slug: string, aceitaPlanoSolto = false): Promise<boolean> {
  if (slug === DEFAULT_TENANT) return true;
  if (await get("SELECT 1 AS x FROM tenants WHERE tenant_id = ? LIMIT 1", [slug])) return true;
  // Endereço antigo de um pet shop que trocou: reservado para sempre (os
  // links e QR codes dele não podem abrir a loja de outra pessoa).
  if (await get("SELECT 1 AS x FROM slugs_antigos WHERE slug = ? LIMIT 1", [slug])) return true;
  for (const tabela of TABELAS_DO_TENANT) {
    const sql = tabela === "tenant_plano" && aceitaPlanoSolto
      ? "SELECT 1 AS x FROM tenant_plano WHERE tenant_id = ? AND plano = 'pago' LIMIT 1"
      : `SELECT 1 AS x FROM ${tabela} WHERE tenant_id = ? LIMIT 1`;
    if (await get(sql, [slug])) return true;
  }
  return false;
}

/**
 * A loja do pedido existe? O piloto `default` sempre existe; os outros
 * precisam da linha em `tenants` (a migração 005 cria a dos pet shops
 * antigos). Rota pública de loja que não existe responde 404 antes de
 * criar qualquer linha.
 */
export async function lojaExiste(tenant: string): Promise<boolean> {
  if (tenant === DEFAULT_TENANT) return true;
  const row = await get("SELECT 1 AS x FROM tenants WHERE tenant_id = ? LIMIT 1", [tenant]);
  return row !== null;
}
