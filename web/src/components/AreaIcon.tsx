import {
  Bath,
  Bed,
  Car,
  FileText,
  Home,
  PawPrint,
  Shirt,
  Sofa,
  Sparkles,
  Trees,
  Utensils,
  Wrench,
} from "lucide-react";

export function AreaIcon({
  name,
  className = "h-4 w-4",
  style,
}: {
  name: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  switch (name) {
    case "utensils":
      return <Utensils className={className} style={style} />;
    case "bath":
      return <Bath className={className} style={style} />;
    case "bed":
      return <Bed className={className} style={style} />;
    case "sofa":
      return <Sofa className={className} style={style} />;
    case "trees":
      return <Trees className={className} style={style} />;
    case "shirt":
      return <Shirt className={className} style={style} />;
    case "wrench":
      return <Wrench className={className} style={style} />;
    case "car":
      return <Car className={className} style={style} />;
    case "file-text":
      return <FileText className={className} style={style} />;
    case "paw-print":
      return <PawPrint className={className} style={style} />;
    case "sparkles":
      return <Sparkles className={className} style={style} />;
    default:
      return <Home className={className} style={style} />;
  }
}
