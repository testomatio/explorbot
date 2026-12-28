use fframes::Svgr;
use fframes::usvgr::PreloadedImageData;
use fframes::usvgr::svgtree::roxmltree::{self, StringStorage};
use fframes::usvgr::svgtree::{AId, Attribute, EId, NestedNodeData, NestedNodeKind, NestedSvgDocument, SvgAttributeValue};
use std::sync::Arc;

/// The `href` that stands for the recording of the scene
pub const CLIP_HREF: &str = "clip";
/// The `href` that stands for the last frame shown before a cut, while the transition from it lasts
pub const PREVIOUS_HREF: &str = "previous";

/// The frames behind an `href` to show at a width of the canvas, bottom first, each with its opacity
pub type Footage<'f> = &'f dyn Fn(&str, f64) -> Vec<(Arc<PreloadedImageData>, f64)>;

/// Turns the markup of a template into a tree of fframes
pub fn parse(markup: &str, clip: Footage) -> Result<Svgr<'static>, String> {
    let document = roxmltree::Document::parse(markup).map_err(|error| error.to_string())?;
    let root = document.root_element();
    if root.tag_name().name() != "g" {
        return Err("a scene must be one <g> element, the page around it is drawn by prima".to_owned());
    }
    Ok(Svgr { svg_tree: NestedSvgDocument::from_nodes(vec![element(root, clip)?]) })
}

fn element(node: roxmltree::Node, clip: Footage) -> Result<Option<NestedNodeData<'static>>, String> {
    let name = node.tag_name().name();
    let tag_name = EId::from_str(name).ok_or_else(|| format!("<{name}> is not an SVG element"))?;
    let attrs = attributes(node)?;
    let href = node.attribute("href").unwrap_or_default();
    if tag_name == EId::Image && (href == CLIP_HREF || href == PREVIOUS_HREF) {
        let width = node.attribute("width").and_then(|value| value.parse().ok()).unwrap_or_default();
        return Ok(footage(attrs, clip(href, width)));
    }

    let holds_text = matches!(tag_name, EId::Text | EId::Tspan);
    let mut children = Vec::new();
    for child in node.children() {
        if child.is_element() {
            children.push(element(child, clip)?);
        }
        if holds_text && child.is_text() {
            children.push(Some(NestedNodeData {
                kind: NestedNodeKind::Text(StringStorage::new_owned(child.text().unwrap_or_default())),
                attrs: Box::new([]),
                children: vec![],
                static_hash: None,
            }));
        }
    }
    Ok(Some(node_data(tag_name, attrs, children)))
}

fn attributes(node: roxmltree::Node) -> Result<Vec<Attribute<'static>>, String> {
    let name = node.tag_name().name();
    let unknown = |attribute: &roxmltree::Attribute| format!("<{name}> has an unknown attribute \"{}\"", attribute.name());
    node.attributes()
        .map(|attribute| {
            let id = AId::from_str(attribute.name()).ok_or_else(|| unknown(&attribute))?;
            Ok(Attribute { name: id, value: SvgAttributeValue::from(attribute.value().to_owned()) })
        })
        .collect()
}

/// The image of the recording, one per frame shown. Blended frames share a group that takes
/// the opacity the template gave the image.
fn footage(attrs: Vec<Attribute<'static>>, layers: Vec<(Arc<PreloadedImageData>, f64)>) -> Option<NestedNodeData<'static>> {
    let layered = layers.len() > 1;
    let (group, own): (Vec<_>, Vec<_>) = attrs.into_iter().partition(|attribute| layered && attribute.name == AId::Opacity);
    let mut images: Vec<Option<NestedNodeData>> = layers
        .into_iter()
        .map(|(image, opacity)| {
            let mut attrs: Vec<Attribute> = own.iter().filter(|attribute| attribute.name != AId::Href).cloned().collect();
            attrs.push(Attribute { name: AId::Href, value: SvgAttributeValue::ImageData(image) });
            if opacity < 1.0 {
                attrs.push(Attribute { name: AId::Opacity, value: SvgAttributeValue::from(opacity.to_string()) });
            }
            Some(node_data(EId::Image, attrs, Vec::new()))
        })
        .collect();
    if !layered {
        return images.pop().flatten();
    }
    Some(node_data(EId::G, group, images))
}

fn node_data(tag_name: EId, attrs: Vec<Attribute<'static>>, children: Vec<Option<NestedNodeData<'static>>>) -> NestedNodeData<'static> {
    NestedNodeData { kind: NestedNodeKind::Element { tag_name }, attrs: attrs.into_boxed_slice(), children, static_hash: None }
}
