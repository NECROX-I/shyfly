import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { ProductArt } from "../../lib/art";
import { img } from "../../lib/format";

const BG = [
  "bg-[#f3e4ec] dark:bg-[#2b1624]",
  "bg-[#fde9e2] dark:bg-[#2d1a1c]",
  "bg-[#e9e2f8] dark:bg-[#221a33]",
  "bg-[#fff0cf] dark:bg-[#2c2414]",
];
const TAG = ["bg-plum-700", "bg-rose-500", "bg-[#7a5fc0]", "bg-gold-600"];

// Up to 6 tiles (set in Admin → Website content). A tile with a photo shows it full-bleed under a soft shade;
// without one it keeps the pastel card + line-art icon. An odd last tile stretches across both columns.
export default function PromoTiles({ tiles = [] }) {
  return (
    <div className="grid h-full grid-cols-2 gap-3 sm:gap-4">
      {tiles.map((t, i) => {
        const photo = !!t.image;
        const wide = tiles.length % 2 === 1 && i === tiles.length - 1;
        return (
          <motion.div
            key={t.tag + i}
            className={wide ? "col-span-2" : ""}
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ delay: i * 0.08, duration: 0.6 }}
          >
            <Link
              to={t.to}
              className={`group relative flex h-full min-h-[168px] flex-col justify-between overflow-hidden rounded-[22px] p-4 transition duration-500 hover:-translate-y-1 hover:shadow-lift sm:min-h-[260px] sm:p-5 ${photo ? "bg-plum-900" : BG[i % 4]}`}
            >
              {photo && (
                <>
                  <img
                    src={img(t.image, 800)}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="absolute inset-0 h-full w-full object-cover transition duration-700 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/15 to-black/25" />
                </>
              )}
              <div className="relative z-10">
                {t.tag && (
                  <span
                    className={`inline-block rounded-full px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-white ${TAG[i % 4]}`}
                  >
                    {t.tag}
                  </span>
                )}
                <h3
                  className={`mt-3 font-display text-[22px] font-semibold leading-[1.05] sm:text-[28px] ${wide ? "max-w-[22ch]" : "max-w-[11ch]"} ${photo ? "text-white drop-shadow" : "text-plum-800"}`}
                >
                  {t.label}
                </h3>
              </div>
              {t.sub && (
                <p
                  className={`relative z-10 text-xs font-medium uppercase tracking-wider ${photo ? "text-white/90" : "text-plum-700/60"}`}
                >
                  {t.sub} →
                </p>
              )}
              {!photo && (
                <>
                  <div className="absolute -bottom-4 -right-4 h-28 w-28 text-plum-700/70 transition duration-700 group-hover:-rotate-6 group-hover:scale-110 sm:h-36 sm:w-36">
                    <ProductArt kind={t.kind} glyphOnly className="h-full w-full" />
                  </div>
                  <div className="absolute -bottom-10 -right-10 h-32 w-32 rounded-full bg-white/50 blur-xl" />
                </>
              )}
            </Link>
          </motion.div>
        );
      })}
    </div>
  );
}
