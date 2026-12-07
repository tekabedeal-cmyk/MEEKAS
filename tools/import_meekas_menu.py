#!/usr/bin/env python3
"""Import the supplied MEEKA'S product workbook into the live product catalog.

The source workbook is never altered. Product names and prices come from it;
categories are assigned from the approved sales-report taxonomy. Products in
Management and Extras remain active for POS use but are excluded by the public
menu endpoint.
"""

from __future__ import annotations

import argparse
import re
import sqlite3
import unicodedata
from collections import Counter
from pathlib import Path

import openpyxl


TENANT_ID = "tenant_001"

CATEGORY_LABELS = {
    "beverage": "Beverage",
    "juice": "Juices & Smoothies",
    "breakfast": "Breakfast",
    "traditional-breakfast": "Traditional Breakfast",
    "ethiopian-specialties": "Ethiopian Specialties",
    "house-special-dishes": "House Special Dishes",
    "chef-special": "Chef Specials",
    "burger": "Burgers",
    "pizza": "Pizzas",
    "pasta": "Pasta",
    "pasta-oven": "Pasta from the Oven",
    "rice": "Rice",
    "noodles": "Noodles",
    "sandwich": "Sandwiches",
    "wrap": "Wraps",
    "salad": "Salads",
    "soup": "Soups",
    "fish": "Fish",
    "chicken": "Chicken",
    "beef": "Beef Items",
    "sizzler": "Sizzler",
    "spring-roll": "Spring Rolls",
    "dessert": "Desserts & Pastry",
    "kids": "Kid's Corner",
    "stir-fried": "Stir Fried",
    "extras": "Extras",
    "management": "Management",
    "other-dishes": "Other Dishes",
}

PREFERRED_DUPLICATE_PRICES = {
    "bonbolino": 52.17,
    "coffee tea sprice": 69.57,
    "fetira with egg": 260.87,
    "hot chocolate": 217.39,
    "vegetable wrap": 260.87,
}

EXTRAS = {
    "foil", "foil temelash", "hot cup big", "hot cup small", "juice cup",
    "pizza take away", "pizza takeaway box", "take away box", "takeaway big",
    "takeaway juice", "scrambled egg extra", "mushroom", "mushrooms",
    "mayaneese", "tuna", "cheese", "egg", "enjera", "ketchup", "bread",
    "black olive",
}

EXPLICIT_CATEGORIES = {
    "bbq dish": "house-special-dishes",
    "boksegna": "dessert",
    "cafe latte": "beverage",
    "canbeief": "house-special-dishes",
    "crerolet muse": "dessert",
    "donat": "dessert",
    "ethio italian": "house-special-dishes",
    "fried pineapple": "dessert",
    "ginger with peanut": "beverage",
    "golden glaze": "beverage",
    "ice cafe": "beverage",
    "kachatura": "traditional-breakfast",
    "lasagna": "pasta-oven",
    "meeka fasting combo": "ethiopian-specialties",
    "melefonia": "dessert",
    "negus": "beverage",
    "normal spruce": "beverage",
    "peanut with ginger": "beverage",
    "secondo misto": "house-special-dishes",
    "sunday branch": "house-special-dishes",
    "venus": "dessert",
}


def normalize(value: str) -> str:
    ascii_value = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", " ", ascii_value.casefold()).strip()


def slugify(value: str, fallback_number: int) -> str:
    slug = normalize(value).replace(" ", "-")
    return slug or f"menu-item-{fallback_number}"


def category_for(name: str) -> str:
    key = normalize(name)
    if key in EXPLICIT_CATEGORIES:
        return EXPLICIT_CATEGORIES[key]
    if key.startswith("s "):
        return "management"
    if key in EXTRAS:
        return "extras"
    if key.startswith("k "):
        return "kids"
    if any(word in key for word in ("juice", "smoothie", "milk shake", "milkshake", "virgin mojito", "mojito")):
        return "juice"
    if any(word in key for word in ("beer", "wine", "coffee", "macchiato", "cappuccino", "tea", "chocolate", "water", "soft drink", "malta", "milk", "americano", "espresso", "frappe", "iced", "alcohol")):
        return "beverage"
    if any(word in key for word in ("torta", "cake", "pastry", "baklava", "bonbolino", "biscuit", "croissant", "cookie", "custard", "denish", "donut", "muffin", "tiramisu", "mille feuille", "chocolate slice", "white forest", "black forest", "caramel")):
        return "dessert"
    if "pizza" in key or key in {"calazoni folded pizza", "quattro stagonie", "ottavo pizza"}:
        return "pizza"
    if "burger" in key or key in {"cheeps", "french fries chips", "french fries"}:
        return "burger"
    if "sandwich" in key:
        return "sandwich"
    if "wrap" in key:
        return "wrap"
    if "noodle" in key:
        return "noodles"
    if "pasta" in key or "macaroni" in key or "spaghetti" in key or "tagliatelle" in key or "napolitana" in key or "carbonara" in key or "alla" in key:
        return "pasta-oven" if any(word in key for word in ("al forno", "pasta al forno", "lasagna")) else "pasta"
    if "rice" in key:
        return "rice"
    if "sizzler" in key:
        return "sizzler"
    if "spring roll" in key or "samosa" in key or "samossa" in key or "sambusa" in key:
        return "spring-roll"
    if "salad" in key:
        return "salad"
    if "soup" in key:
        return "soup"
    if any(word in key for word in ("fish", "nile perch", "koroso", "caribbean")):
        return "fish"
    if "chicken" in key or "chikina" in key or "whole roosted" in key or "half roasted" in key or "stuffed chicken" in key:
        return "chicken"
    if any(word in key for word in ("beef", "steak", "kebab", "stroganott", "gorden bull", "royal steak")):
        return "beef"
    if any(word in key for word in ("fetira", "chechebsa", "foul", "ful", "kinche", "firfir", "kuch kuch", "kuchkuch", "fata")):
        return "traditional-breakfast"
    if any(word in key for word in ("pancake", "egg", "omlette", "omelette", "french toast", "american pancake", "breakfast")):
        return "breakfast"
    if any(word in key for word in ("shiro", "dulet", "tibs", "tegabino", "bozena", "lamb", "meeka combo", "meeka abba", "zilzl", "timatim")):
        return "ethiopian-specialties"
    if any(word in key for word in ("special", "ertale", "aadabiya", "veggie feast", "weekend", "supereme", "italian highlight", "italy delight")):
        return "house-special-dishes"
    if "stir" in key or "house special fry" in key:
        return "stir-fried"
    return "other-dishes"


def read_products(source_path: Path) -> list[dict]:
    sheet = openpyxl.load_workbook(source_path, read_only=True, data_only=True).active
    candidates: dict[str, list[dict]] = {}
    for row_number, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        name = str(row[4] or "").strip()
        price = row[7]
        if not name or not isinstance(price, (int, float)):
            continue
        key = normalize(name)
        candidates.setdefault(key, []).append({"name": name, "price": round(float(price), 2), "row": row_number})

    products: list[dict] = []
    used_ids: Counter[str] = Counter()
    for key, rows in candidates.items():
        preferred_price = PREFERRED_DUPLICATE_PRICES.get(key)
        selected = next((item for item in rows if item["price"] == preferred_price), rows[0])
        category = category_for(selected["name"])
        base_id = f"{category}-{slugify(selected['name'], selected['row'])}"
        used_ids[base_id] += 1
        product_id = base_id if used_ids[base_id] == 1 else f"{base_id}-{used_ids[base_id]}"
        products.append({
            "id": product_id,
            "category": category,
            "category_label": CATEGORY_LABELS[category],
            "name": selected["name"],
            "description": "",
            "price": selected["price"],
            "image_url": "",
            "sort_order": 0,
            "is_active": 1,
        })

    products.sort(key=lambda item: (item["category_label"], item["name"].casefold()))
    for index, product in enumerate(products, start=1):
        product["sort_order"] = index * 10
    return products


def import_catalog(database_path: Path, source_path: Path, tenant_id: str) -> dict[str, int]:
    products = read_products(source_path)
    with sqlite3.connect(database_path) as connection:
        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute("DELETE FROM product_recipes WHERE tenant_id = ?", (tenant_id,))
        connection.execute("DELETE FROM products WHERE tenant_id = ?", (tenant_id,))
        connection.executemany(
            """
            INSERT INTO products (
                tenant_id, id, category, category_label, name, description,
                price, image_url, sort_order, is_active
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (tenant_id, product["id"], product["category"], product["category_label"], product["name"],
                 product["description"], product["price"], product["image_url"], product["sort_order"], product["is_active"])
                for product in products
            ],
        )
    categories = Counter(product["category_label"] for product in products)
    return {"products": len(products), "categories": len(categories), "pos_only": sum(1 for p in products if p["category"] in {"extras", "management"})}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--database", type=Path, default=Path("backend/gezi.db"))
    parser.add_argument("--tenant", default=TENANT_ID)
    args = parser.parse_args()
    if not args.source.is_file():
        raise SystemExit(f"Source workbook not found: {args.source}")
    if not args.database.is_file():
        raise SystemExit(f"Database not found: {args.database}")
    summary = import_catalog(args.database, args.source, args.tenant)
    print(f"Imported {summary['products']} products in {summary['categories']} categories; {summary['pos_only']} are POS-only.")


if __name__ == "__main__":
    main()
