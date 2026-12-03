<p align="center"><b>English</b> &nbsp;·&nbsp; <a href="README.md">Français</a></p>

# Rase

In-browser image editor for cropping, annotating, and erasing areas before sharing a screenshot.

- Past (`Ctrl+V`), drag-and-drop or open image.
- Copy the result to the clipboard (`Ctrl+C`) or download it as a PNG or JPEG
- Delete an area: solid color, automatic background, dummy mosaic, or transparency
- Crop, arrows, lines, frames, ovals, pencil, highlighter, text, numbers
- Move, resize, and edit each element after placing it

## Privacy

All processing takes place in the browser. The page does not send any images or load any external resources. Only the tool settings (colors, sizes) are stored in local storage.

The copied or downloaded image is flattened: the content of the erased areas is not included, and the original metadata is not retained.

Keep in mind:

- In the editor, a erased area remains editable as long as the tab is open;
- The original image still exists elsewhere (source file, clipboard history);
- The size of an erased area can provide a clue about the length of a text.

## Usage

No dependencies or build steps. To test locally:

```
python -m http.server
```

And open : `http://localhost:8000`.
