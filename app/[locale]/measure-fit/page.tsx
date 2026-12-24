import { TruncatedRun } from "@/app/[locale]/dashboard/groups/[id]/_components/truncated-run";

const LAT = "[UI TEST] Latin truncation sample with a name long enough to cut";
const AR = "ملاحظات التخطيط الربعي لرحلة الفريق: يُتابع السفر والإقامة والوجبات المشتركة هنا.";
const CLASS = "overflow-hidden whitespace-nowrap text-xl font-bold text-text-primary";

export default function MeasureFit() {
  return (
    <main style={{ padding: 16 }}>
      {[
        { id: "box598-latin", width: 598, text: LAT },
        { id: "box598-arabic", width: 598, text: AR },
        { id: "box200-latin", width: 200, text: LAT },
        { id: "box200-arabic", width: 200, text: AR },
      ].map((c) => (
        <div key={c.id} id={c.id} style={{ width: c.width, maxWidth: "100%", marginBottom: 12 }}>
          <TruncatedRun text={c.text} className={CLASS} />
        </div>
      ))}
    </main>
  );
}
