import type { Product } from "#database/store";
import { form } from "#menus/ui";

export function editor(product?: Product) {
  return form(
    `products:save:${product?.id ?? "new"}`,
    product ? "Editar produto" : "Novo produto",
    [
      { key: "name", label: "Nome do produto", max: 80, value: product?.name },
      {
        key: "description",
        label: "Descrição",
        max: 180,
        value: product?.description,
        optional: true,
      },
      {
        key: "cents",
        label: "Preço em centavos (100 = R$ 1,00)",
        max: 8,
        value: product && String(product.cents),
      },
    ],
  );
}
