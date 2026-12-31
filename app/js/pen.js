// For a drawing that is made once and has to stay. In normal memory it outlives a crash of
// the graphics driver, which takes along everything that is drawn on the graphics card.
export const pen = (canvas) => canvas.getContext('2d', { willReadFrequently: true });
