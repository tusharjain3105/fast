// ---------------------------------------------------------------------------
// Seed — populates 30 home decor products across Vases, Lamps, and Wall Art.
// Run: `bun run db/seed.ts` from the aura-home directory.
// ---------------------------------------------------------------------------

import { db } from "./index";
import { type NewProduct, products } from "./schema";

const SEED_DATA: NewProduct[] = [
  // ─── Vases (10) ────────────────────────────────────────────────────────
  {
    name: "Minimalist Ceramic Bud Vase",
    description:
      "A sleek, hand-thrown ceramic bud vase with a matte white finish. Perfect for a single stem on your nightstand.",
    price: 38,
    category: "Vases",
    image: "https://images.unsplash.com/photo-1612198188517-2d2e3a1b1228?w=600&h=600&fit=crop",
    stock: 24,
  },
  {
    name: "Brushed Terracotta Floor Vase",
    description:
      "An oversized terracotta floor vase with an earthy brushed texture. A statement piece for entryways and living rooms.",
    price: 129,
    category: "Vases",
    image: "https://images.unsplash.com/photo-1581783898377-1c85bf937427?w=600&h=600&fit=crop",
    stock: 8,
  },
  {
    name: "Frosted Glass Cylinder Vase",
    description:
      "Modern frosted glass vase with a gentle taper. Catches soft light beautifully on a windowsill.",
    price: 52,
    category: "Vases",
    image: "https://images.unsplash.com/photo-1616530940355-351fabd9524b?w=600&h=600&fit=crop",
    stock: 18,
  },
  {
    name: "Speckled Stoneware Jug Vase",
    description:
      "Rustic jug-shaped stoneware vase with a speckled glaze. Ideal for dried arrangement or fresh wildflowers.",
    price: 64,
    category: "Vases",
    image: "https://images.unsplash.com/photo-1578500494198-246f612d3b3d?w=600&h=600&fit=crop",
    stock: 15,
  },
  {
    name: "Ribbed Black Ceramic Vase",
    description:
      "Vertically ribbed ceramic vase in deep matte black. Adds sculptural depth to any shelf.",
    price: 45,
    category: "Vases",
    image: "https://images.unsplash.com/photo-1567225591450-06036b3392a6?w=600&h=600&fit=crop",
    stock: 22,
  },
  {
    name: "Handblown Amber Glass Vase",
    description:
      "Artisan handblown amber glass vase, each one unique. Warm tones that glow in afternoon light.",
    price: 89,
    category: "Vases",
    image: "https://images.unsplash.com/photo-1513519245088-0e12902e35ca?w=600&h=600&fit=crop",
    stock: 6,
  },
  {
    name: "Concrete Geometric Vase",
    description:
      "Angular concrete vase with a raw industrial finish. Perfect for succulents or air plants.",
    price: 34,
    category: "Vases",
    image: "https://images.unsplash.com/photo-1485955900006-10f4d324d411?w=600&h=600&fit=crop",
    stock: 30,
  },
  {
    name: "Porcelain Crescent Moon Vase",
    description:
      "Delicate porcelain vase inspired by the crescent moon. A conversation starter on any mantle.",
    price: 72,
    category: "Vases",
    image: "https://images.unsplash.com/photo-1584589167171-541ce45f1eea?w=600&h=600&fit=crop",
    stock: 11,
  },
  {
    name: "Woven Rattan Vase Cover",
    description:
      "Natural rattan sleeve that transforms any glass jar into a boho-chic vase. Lightweight and textural.",
    price: 29,
    category: "Vases",
    image: "https://images.unsplash.com/photo-1598300042247-d088f8ab3a91?w=600&h=600&fit=crop",
    stock: 35,
  },
  {
    name: "Tall Fluted Ceramic Vase",
    description:
      "Tall fluted ceramic vase in sage green. Designed for dramatic long-stem arrangements.",
    price: 78,
    category: "Vases",
    image: "https://images.unsplash.com/photo-1622398925373-3f91b1e275f5?w=600&h=600&fit=crop",
    stock: 13,
  },

  // ─── Lamps (10) ────────────────────────────────────────────────────────
  {
    name: "Sculptural Arc Floor Lamp",
    description:
      "Sweeping brass arc lamp with a linen drum shade. Casts a warm downward pool of light over a reading nook.",
    price: 249,
    category: "Lamps",
    image: "https://images.unsplash.com/photo-1507473885765-e6ed057ab6fe?w=600&h=600&fit=crop",
    stock: 5,
  },
  {
    name: "Frosted Mushroom Table Lamp",
    description:
      "Retro-inspired mushroom lamp with frosted glass dome. Soft ambient glow, no harsh edges.",
    price: 119,
    category: "Lamps",
    image: "https://images.unsplash.com/photo-1513506003901-1e6a229e2d15?w=600&h=600&fit=crop",
    stock: 14,
  },
  {
    name: "Rattan Pendant Lamp",
    description:
      "Hand-woven rattan pendant lamp that casts beautiful shadow patterns on walls and ceilings.",
    price: 159,
    category: "Lamps",
    image: "https://images.unsplash.com/photo-1524484485831-a92ffc0de03f?w=600&h=600&fit=crop",
    stock: 9,
  },
  {
    name: "Concrete Cylinder Desk Lamp",
    description:
      "Industrial concrete base with exposed Edison bulb. Minimal, modern, and endlessly cool.",
    price: 79,
    category: "Lamps",
    image: "https://images.unsplash.com/photo-1494438639946-1ebd1d20bf85?w=600&h=600&fit=crop",
    stock: 20,
  },
  {
    name: "Ceramic Globe Nightstand Lamp",
    description:
      "Handmade ceramic globe with a warm LED inside. Touchless dimming via built-in sensor.",
    price: 95,
    category: "Lamps",
    image: "https://images.unsplash.com/photo-1540932239986-30128078f3c5?w=600&h=600&fit=crop",
    stock: 17,
  },
  {
    name: "Paper Lantern Floor Lamp",
    description:
      "Japanese-inspired mulberry paper lantern on a timber tripod base. Diffused, calming light.",
    price: 189,
    category: "Lamps",
    image: "https://images.unsplash.com/photo-1530603907829-659dc1d5d42b?w=600&h=600&fit=crop",
    stock: 7,
  },
  {
    name: "Brass Articulating Wall Sconce",
    description:
      "Vintage-style brass sconce with a swivel arm. Direct light exactly where you need it.",
    price: 109,
    category: "Lamps",
    image: "https://images.unsplash.com/photo-1543198126-a8ad8e39ac73?w=600&h=600&fit=crop",
    stock: 12,
  },
  {
    name: "LED Ring Table Lamp",
    description:
      "Modern ring-shaped LED lamp with warm/cool toggle. Doubles as a striking desk sculpture.",
    price: 139,
    category: "Lamps",
    image: "https://images.unsplash.com/photo-1534105615256-13940a56ff44?w=600&h=600&fit=crop",
    stock: 10,
  },
  {
    name: "Terrazzo Base Lamp",
    description:
      "Terrazzo composite base with linen shade. Each lamp has a unique chip pattern — no two alike.",
    price: 149,
    category: "Lamps",
    image: "https://images.unsplash.com/photo-1493666438817-866a91353ca9?w=600&h=600&fit=crop",
    stock: 6,
  },
  {
    name: "Smoked Glass Orb Pendant",
    description:
      "Smoked glass orb pendant lamp with brass hardware. Moody and sophisticated over a dining table.",
    price: 199,
    category: "Lamps",
    image: "https://images.unsplash.com/photo-1517991104123-1d56a6e81ed9?w=600&h=600&fit=crop",
    stock: 4,
  },

  // ─── Wall Art (10) ─────────────────────────────────────────────────────
  {
    name: "Abstract Brushstroke Canvas",
    description:
      "Large-format abstract canvas with bold brushstrokes in ochre and charcoal. Gallery-wrapped, ready to hang.",
    price: 189,
    category: "Wall Art",
    image: "https://images.unsplash.com/photo-1541961017774-22349e4a1262?w=600&h=600&fit=crop",
    stock: 10,
  },
  {
    name: "Botanical Line Drawing Set",
    description:
      "Set of three botanical line drawings on heavyweight cotton paper. Minimal and timeless.",
    price: 79,
    category: "Wall Art",
    image: "https://images.unsplash.com/photo-1582845512747-e42001c95638?w=600&h=600&fit=crop",
    stock: 25,
  },
  {
    name: "Woven Fiber Wall Hanging",
    description:
      "Handwoven macramé and jute wall hanging with wooden dowel. Adds texture and warmth.",
    price: 119,
    category: "Wall Art",
    image: "https://images.unsplash.com/photo-1598532163257-ae3c6b2524df?w=600&h=600&fit=crop",
    stock: 8,
  },
  {
    name: "Coastal Photography Print",
    description:
      "Fine art print of misty coastal cliffs at dawn. Printed on archival matte paper, unframed.",
    price: 59,
    category: "Wall Art",
    image: "https://images.unsplash.com/photo-1518998053901-5348d3961a04?w=600&h=600&fit=crop",
    stock: 32,
  },
  {
    name: "Geometric Metal Wall Sculpture",
    description:
      "Laser-cut steel wall sculpture with overlapping geometric shapes. Powder-coated in matte gold.",
    price: 249,
    category: "Wall Art",
    image: "https://images.unsplash.com/photo-1526304640581-d334cdbbf45e?w=600&h=600&fit=crop",
    stock: 4,
  },
  {
    name: "Terracotta Relief Panel",
    description:
      "Handpressed terracotta relief in an arched design. Mediterranean warmth for any wall.",
    price: 169,
    category: "Wall Art",
    image: "https://images.unsplash.com/photo-1577083552431-6e5fd01988ec?w=600&h=600&fit=crop",
    stock: 6,
  },
  {
    name: "Watercolor Sunset Triptych",
    description:
      "Three-panel watercolor sunset in coral and lavender tones. Each panel 30×40cm, sold as a set.",
    price: 139,
    category: "Wall Art",
    image: "https://images.unsplash.com/photo-1579783902614-a3fb3927b6a5?w=600&h=600&fit=crop",
    stock: 11,
  },
  {
    name: "Vintage Map Linen Print",
    description:
      "Reproduction of a 1780s cartographic map printed on natural linen. Scholarly and decorative.",
    price: 89,
    category: "Wall Art",
    image: "https://images.unsplash.com/photo-1524578271613-d550eacf6090?w=600&h=600&fit=crop",
    stock: 19,
  },
  {
    name: "Minimalist Horizon Canvas",
    description:
      "Expansive horizon line in soft earth tones on stretched canvas. Calming presence in bedrooms and offices.",
    price: 159,
    category: "Wall Art",
    image: "https://images.unsplash.com/photo-1533158326339-7f3cf2404354?w=600&h=600&fit=crop",
    stock: 9,
  },
  {
    name: "Pressed Flower Shadowbox",
    description:
      "Real pressed wildflowers arranged in a deep shadowbox frame with UV-protective glass.",
    price: 349,
    category: "Wall Art",
    image: "https://images.unsplash.com/photo-1490750967868-88aa4f44baee?w=600&h=600&fit=crop",
    stock: 3,
  },
];

async function seed() {
  console.log("🌱 Seeding Aura Home products...");

  // Push the schema to create the table if it doesn't exist.
  // In a real app you'd use `bun fast db:push`; here we do it inline for portability.
  db.run(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      price REAL NOT NULL,
      category TEXT NOT NULL,
      image TEXT NOT NULL,
      stock INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    )
  `);

  // Clear existing data for idempotent re-seeding.
  db.run("DELETE FROM products");

  // Insert all seed products.
  const now = new Date();
  for (const product of SEED_DATA) {
    db.insert(products)
      .values({ ...product, createdAt: now })
      .run();
  }

  console.log(`✅ Seeded ${SEED_DATA.length} products.`);
}

seed();
