/** The card while setup is not done: the way back to it, in the lesson card's place (N1). */
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { Plate } from "@app/ui";
import type { TodayView } from "../../services/types.js";
import "./notes.css";

export const SetupCard: (p: { view: TodayView | null }) => ReactNode = () => (
  <section className="td-plate">
    <Plate as="div">
      <Link to="/welcome" className="td-setup">
        <span className="td-title">Finish setting up</span>
        <span className="td-line">
          Answer a few questions to get your first story at your level.
        </span>
        <ArrowRight size={16} aria-hidden />
      </Link>
    </Plate>
  </section>
);
