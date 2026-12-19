// Browser-only archive and raster PDF output; no external dependencies.
const encoder = new TextEncoder();
const bytes = s => encoder.encode(s);
function crc32(data) {
    let crc = 0xffffffff;
    for (const b of data) {
        crc ^= b;
        for (let i=0;i<8;i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
}
export async function pngArchive(pages) {
    const parts=[], directory=[];
    let offset=0, directorySize=0;
    if (pages.length>65535) throw Error('ZIPのページ数上限を超えています');
    for (let i=0;i<pages.length;i++) {
        const name=bytes(`page_${String(i+1).padStart(Math.max(3,String(pages.length).length),'0')}.png`);
        const data=new Uint8Array(await pages[i].arrayBuffer()), size=data.length, crc=crc32(data);
        const local=new Uint8Array(30+name.length), central=new Uint8Array(46+name.length);
        const l=new DataView(local.buffer), c=new DataView(central.buffer);
        l.setUint32(0,0x04034b50,true); l.setUint16(4,20,true); l.setUint16(12,33,true);
        l.setUint32(14,crc,true); l.setUint32(18,size,true); l.setUint32(22,size,true); l.setUint16(26,name.length,true); local.set(name,30);
        c.setUint32(0,0x02014b50,true); c.setUint16(4,20,true); c.setUint16(6,20,true); c.setUint16(14,33,true);
        c.setUint32(16,crc,true); c.setUint32(20,size,true); c.setUint32(24,size,true); c.setUint16(28,name.length,true); c.setUint32(42,offset,true); central.set(name,46);
        parts.push(local,pages[i]); directory.push(central); offset+=local.length+size; directorySize+=central.length;
        if(offset+directorySize+22>0xffffffff) throw Error('ZIPの容量上限を超えています');
    }
    const end=new Uint8Array(22), e=new DataView(end.buffer);
    e.setUint32(0,0x06054b50,true); e.setUint16(8,pages.length,true); e.setUint16(10,pages.length,true); e.setUint32(12,directorySize,true); e.setUint32(16,offset,true);
    return new Blob([...parts,...directory,end],{type:'application/zip'});
}
export function rasterPdf(pages,width,height) {
    const parts=[], offsets=[0]; let length=0;
    const append=value=>{const part=typeof value==='string'?bytes(value):value; parts.push(part); length+=part.size ?? part.byteLength;};
    const object=(id,content)=>{offsets[id]=length;append(`${id} 0 obj\n`);for(const p of content)append(p);append('\nendobj\n');};
    const pw=595.275591, ph=841.889764;
    append('%PDF-1.4\n');
    object(1,['<< /Type /Catalog /Pages 2 0 R >>']);
    object(2,[`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_,i)=>`${3+i*3} 0 R`).join(' ')}] >>`]);
    pages.forEach((jpeg,i)=>{
        const id=3+i*3, commands=`q\n${pw} 0 0 ${ph} 0 0 cm\n/Im0 Do\nQ\n`;
        object(id,[`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${id+1} 0 R >> >> /Contents ${id+2} 0 R >>`]);
        object(id+1,[`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.size} >>\nstream\n`,jpeg,'\nendstream']);
        object(id+2,[`<< /Length ${bytes(commands).length} >>\nstream\n${commands}endstream`]);
    });
    const xref=length;
    append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
    for(const offset of offsets.slice(1)) append(`${String(offset).padStart(10,'0')} 00000 n \n`);
    append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts,{type:'application/pdf'});
}
