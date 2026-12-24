//! Small, editable 16:9 PresentationML export. Model output is limited to
//! plain text: the app owns all relationships, geometry and package names.
use super::types::Res;
use serde::Deserialize;
use std::io::{Cursor, Write};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Slide {
    pub title: String,
    pub points: Vec<String>,
}
const NS: &str = r#"xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main""#;
const GROUP: &str = r#"<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>"#;
fn xml(s: &str) -> String {
    s.chars()
        .filter(|ch| !ch.is_control() && !matches!(ch, '\u{fffe}' | '\u{ffff}'))
        .collect::<String>()
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}
fn rels(rows: &[(&str, String)]) -> String {
    let mut data =
        r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#
            .to_owned();
    for (i, (kind, target)) in rows.iter().enumerate() {
        data.push_str(&format!(r#"<Relationship Id="rId{}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/{kind}" Target="{target}"/>"#,i+1))
    }
    data + "</Relationships>"
}
fn theme() -> String {
    let colors = [
        ("dk1", "131D32"),
        ("lt1", "FFFFFF"),
        ("dk2", "2A3D55"),
        ("lt2", "F2F6FA"),
        ("accent1", "3A54C8"),
        ("accent2", "43CFB0"),
        ("accent3", "D3A54F"),
        ("accent4", "8268CC"),
        ("accent5", "247295"),
        ("accent6", "F08A70"),
        ("hlink", "234D9C"),
        ("folHlink", "806697"),
    ]
    .map(|(k, v)| format!(r#"<a:{k}><a:srgbClr val="{v}"/></a:{k}>"#))
    .join("");
    let fonts=["majorFont","minorFont"].map(|tag|format!(r#"<a:{tag}><a:latin typeface="Aptos"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface="Arial"/></a:{tag}>"#)).join("");
    let fills = r#"<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>"#.repeat(3);
    let lines=r#"<a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln>"#.repeat(3);
    let effects = "<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3);
    format!(
        r#"<a:theme {NS} name="Harbor"><a:themeElements><a:clrScheme name="Harbor">{colors}</a:clrScheme><a:fontScheme name="Harbor">{fonts}</a:fontScheme><a:fmtScheme name="Harbor"><a:fillStyleLst>{fills}</a:fillStyleLst><a:lnStyleLst>{lines}</a:lnStyleLst><a:effectStyleLst>{effects}</a:effectStyleLst><a:bgFillStyleLst>{fills}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>"#
    )
}
fn shape(id: usize, rect: [usize; 4], size: usize, color: &str, bold: bool, text: &str) -> String {
    let [x, y, w, h] = rect.map(|n| n * 9525);
    let b = usize::from(bold);
    let body = if size == 0 {
        format!(r#"<a:solidFill><a:srgbClr val="{color}"/></a:solidFill>"#)
    } else {
        "<a:noFill/>".into()
    };
    let text = xml(text);
    let para = if size == 0 {
        String::new()
    } else {
        format!(
            r#"<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="{size}" b="{b}"><a:solidFill><a:srgbClr val="{color}"/></a:solidFill><a:latin typeface="Aptos"/><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t>{text}</a:t></a:r></a:p></p:txBody>"#
        )
    };
    format!(
        r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="Element {id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{w}" cy="{h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>{body}<a:ln><a:noFill/></a:ln></p:spPr>{para}</p:sp>"#
    )
}
fn content(s: &Slide, i: usize, count: usize) -> String {
    let cover = i == 1;
    let (bg, fg, accent, sub, line) = if cover {
        ("14223C", "FFFFFF", "77E3C9", "DFE8F7", "374660")
    } else {
        ("F7F9FC", "152035", "3156C8", "283C54", "D6DEEA")
    };
    let mut shapes = shape(2, [82, 64, 76, 6], 0, accent, false, "");
    shapes += &shape(
        3,
        [1060, 50, 146, 32],
        1350,
        accent,
        true,
        &format!("{i:02}    /    {count:02}"),
    );
    let short = s.title.chars().count() <= 19;
    let title_box = if cover && s.points.len() <= 2 {
        [82, 160, 1100, 176]
    } else {
        [82, 78, 1116, 115]
    };
    shapes += &shape(
        4,
        title_box,
        match (cover, short) {
            (true, true) => 4000,
            (true, false) => 3050,
            (false, true) => 3150,
            _ => 2500,
        },
        fg,
        true,
        &s.title,
    );
    let offset = if cover && s.points.len() <= 2 {
        355
    } else {
        208
    };
    let row = ((657 - offset) / s.points.len()).min(150);
    for (n, t) in s.points.iter().enumerate() {
        let y = offset + n * row;
        shapes += &shape(5 + n * 3, [82, y, 1116, 1], 0, line, false, "");
        shapes += &shape(
            6 + n * 3,
            [82, y, 70, row],
            1550,
            accent,
            true,
            &format!("{:02}", n + 1),
        );
        shapes += &shape(
            7 + n * 3,
            [164, y, 1028, row],
            if t.chars().count() > 62 {
                1560
            } else if t.chars().count() > 34 {
                1850
            } else {
                2200
            },
            sub,
            false,
            t,
        );
    }
    format!(
        r#"<p:sld {NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="{bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>{GROUP}{shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>"#
    )
}

pub fn render(slides: &[Slide]) -> Res<(Vec<u8>, String)> {
    if !(3..=16).contains(&slides.len())
        || slides.iter().any(|s| {
            s.title.trim().is_empty()
                || s.title.chars().count() > 42
                || !(1..=5).contains(&s.points.len())
                || s.points
                    .iter()
                    .any(|p| p.trim().is_empty() || p.chars().count() > 74)
        })
    {
        return Err("需要 3～16 页，标题限 42 字，每页 1～5 条要点，每条不超过 74 字".into());
    }
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    let mut put = |path: &str, body: &str| -> Res<()> {
        zip.start_file(
            path,
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated),
        )
        .map_err(|_| "创建 PPT 部件失败")?;
        write!(
            zip,
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>{body}"
        )
        .map_err(|_| "写入 PPT 部件失败".into())
    };
    let mut types=r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>"#.to_owned();
    let mut refs = vec![("slideMaster", "slideMasters/slideMaster1.xml".into())];
    let mut ids = String::new();
    let mut preview = String::new();
    for (n, s) in slides.iter().enumerate() {
        let i = n + 1;
        preview.push_str(&format!(
            "第 {i} 页  {}\n• {}\n\n",
            s.title,
            s.points.join("\n• ")
        ));
        types.push_str(&format!(r#"<Override PartName="/ppt/slides/slide{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>"#));
        ids.push_str(&format!(
            r#"<p:sldId id="{}" r:id="rId{}"/>"#,
            255 + i,
            i + 1
        ));
        refs.push(("slide", format!("slides/slide{i}.xml")));
        put(
            &format!("ppt/slides/slide{i}.xml"),
            &content(s, i, slides.len()),
        )?;
        put(
            &format!("ppt/slides/_rels/slide{i}.xml.rels"),
            &rels(&[("slideLayout", "../slideLayouts/slideLayout1.xml".into())]),
        )?;
    }
    put("[Content_Types].xml", &(types + "</Types>"))?;
    put(
        "_rels/.rels",
        &rels(&[("officeDocument", "ppt/presentation.xml".into())]),
    )?;
    put(
        "ppt/presentation.xml",
        &format!(
            r#"<p:presentation {NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>{ids}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>"#
        ),
    )?;
    put("ppt/_rels/presentation.xml.rels", &rels(&refs))?;
    put("ppt/theme/theme1.xml", &theme())?;
    put(
        "ppt/slideMasters/slideMaster1.xml",
        &format!(
            r#"<p:sldMaster {NS}><p:cSld><p:spTree>{GROUP}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>"#
        ),
    )?;
    put(
        "ppt/slideMasters/_rels/slideMaster1.xml.rels",
        &rels(&[
            ("slideLayout", "../slideLayouts/slideLayout1.xml".into()),
            ("theme", "../theme/theme1.xml".into()),
        ]),
    )?;
    put(
        "ppt/slideLayouts/slideLayout1.xml",
        &format!(
            r#"<p:sldLayout {NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>{GROUP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"#
        ),
    )?;
    put(
        "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
        &rels(&[("slideMaster", "../slideMasters/slideMaster1.xml".into())]),
    )?;
    let bytes = zip.finish().map_err(|_| "PPTX 打包失败")?.into_inner();
    verify(&bytes)?;
    Ok((bytes, preview))
}
pub fn verify(bytes: &[u8]) -> Res<()> {
    let mut z = ZipArchive::new(Cursor::new(bytes)).map_err(|_| "PPTX 容器不可读")?;
    for name in [
        "[Content_Types].xml",
        "_rels/.rels",
        "ppt/presentation.xml",
        "ppt/_rels/presentation.xml.rels",
        "ppt/slideMasters/slideMaster1.xml",
        "ppt/slideLayouts/slideLayout1.xml",
        "ppt/theme/theme1.xml",
    ] {
        z.by_name(name)
            .map_err(|_| format!("缺少 PPTX 部件 · {name}"))?;
    }
    let n = z
        .file_names()
        .filter(|p| p.starts_with("ppt/slides/slide") && p.ends_with(".xml"))
        .count();
    if !(3..=16).contains(&n) {
        return Err("PPTX 页数异常".into());
    }
    for i in 1..=n {
        z.by_name(&format!("ppt/slides/slide{i}.xml"))
            .map_err(|_| "PPTX 缺页")?;
        z.by_name(&format!("ppt/slides/_rels/slide{i}.xml.rels"))
            .map_err(|_| "PPTX 缺少页面关系")?;
    }
    Ok(())
}
