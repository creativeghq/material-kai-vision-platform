import { useState } from 'react';
import { Download, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { BeforeAfterSlider } from '@/components/core/ui/before-after-slider';

interface VirtualStagingViewerProps {
  resultImageUrl: string;
  sourceImageUrl?: string;
  room: string;
  furnitureStyle: string;
  creditsUsed: number;
  onAnalyzeQuality?: () => void;
}

export function VirtualStagingViewer({
  resultImageUrl,
  sourceImageUrl,
  room,
  furnitureStyle,
  creditsUsed,
  onAnalyzeQuality,
}: VirtualStagingViewerProps) {
  const [showComparison, setShowComparison] = useState(false);

  const handleDownload = () => {
    const a = document.createElement('a');
    a.href = resultImageUrl;
    a.download = `virtual-staging-${room.toLowerCase().replace(/\s+/g, '-')}.jpg`;
    a.click();
  };

  return (
    <div className="space-y-3">
      {/* Comparison viewer or single image */}
      {showComparison && sourceImageUrl ? (
        <BeforeAfterSlider
          className="aspect-[16/10] w-full rounded-xl border border-border shadow-md"
          before={{ src: sourceImageUrl, alt: 'Original room', label: 'Original' }}
          after={{ src: resultImageUrl, alt: `Staged — ${room}`, label: 'Staged' }}
        />
      ) : (
        <img
          src={resultImageUrl}
          alt={`Virtual staging — ${room}`}
          className="w-full rounded-xl border border-border shadow-md object-cover"
          loading="lazy"
        />
      )}

      {/* Info bar */}
      <div className="flex items-center gap-2 text-xs text-muted-foreground flex-wrap">
        <span className="bg-primary/10 text-primary px-2 py-0.5 rounded-full">{room}</span>
        <span className="bg-accent px-2 py-0.5 rounded-full">{furnitureStyle}</span>
        <span className="ml-auto">{creditsUsed} credits used</span>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-2 flex-wrap">
        <Button variant="outline" size="sm" className="gap-2" onClick={handleDownload}>
          <Download className="h-4 w-4" />
          Download
        </Button>
        {sourceImageUrl && (
          <Button
            variant="outline"
            size="sm"
            className="gap-2"
            onClick={() => setShowComparison(!showComparison)}
          >
            <SlidersHorizontal className="h-4 w-4" />
            {showComparison ? 'Hide Comparison' : 'Before / After'}
          </Button>
        )}
        {onAnalyzeQuality && (
          <Button variant="outline" size="sm" className="gap-2" onClick={onAnalyzeQuality}>
            Analyze quality
          </Button>
        )}
      </div>
    </div>
  );
}
