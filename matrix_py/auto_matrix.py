import os
import cv2
import numpy as np
from PIL import Image

# NOTE: before reading this code, take a look at these two links:
# https://opencv.org/text-detection-and-removal-using-opencv/#h-text-detection-models-in-opencv
# https://docs.opencv.org/4.13.0/d4/d43/tutorial_dnn_text_spotting.html
# the models used for text detection in images is found in the second link, where you can find the ONNX model files!

# opencv model used for text detection requires multiples of 16, so...
# truncation necessary to ensure correct dimensions. trunc16() is helper func for size16
def trunc16(value):
    return max(16, (int(value) // 16) * 16)


# image passed from pdf2image.py is within the file format of a PIL image obj. parse its size...
def size16(image):
    if isinstance(image, Image.Image):
        w, h = image.size
    elif isinstance(image, np.ndarray):
        h, w = image.shape[:2]
    elif isinstance(image, str):
        arr = cv2.imread(image)
        if arr is None:
            raise FileNotFoundError(f"Could not read image at: {image}")
        h, w = arr.shape[:2]
    else:
        raise TypeError(f"Unsupported image type: {type(image)}")

    return (trunc16(w), trunc16(h))


# bgr array coloring is needed for opencv, so ensuring this in case...
def _to_bgr_array(image):
    if isinstance(image, Image.Image):
        rgb = np.array(image.convert("RGB"), dtype=np.uint8)
        return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    if isinstance(image, np.ndarray):
        return image.copy()
    if isinstance(image, str):
        arr = cv2.imread(image)
        if arr is None:
            raise FileNotFoundError(f"Could not read image at: {image}")
        return arr
    raise TypeError(f"Unsupported image type: {type(image)}")


# passed the pdf2image source from pdf2image.py, alongside onnx model paths from onnxFileWin...
# the model fills in text regions with an inpaint to remove text alone
def remove_text_with_onnx(
    image_source,
    db50_onnx_path,
    db18_onnx_path,
    output_inpainted_path,
    input_size=None,
    conf_thresh=0.8,
    nms_thresh=0.4,
    bin_thresh=0.3,
    poly_thresh=0.5,
):
    image1 = _to_bgr_array(image_source)

    if input_size is None:
        src_h, src_w = image1.shape[:2]
        resolved_size = (
            max(32, (src_w // 32) * 32),
            max(32, (src_h // 32) * 32),
        )
    else:
        resolved_size = (
            max(32, (int(input_size[0]) // 32) * 32),
            max(32, (int(input_size[1]) // 32) * 32),
        )

    image = cv2.resize(image1, resolved_size, interpolation=cv2.INTER_AREA)
    orig_image = image.copy()

    mean = (122.67891434, 116.66876762, 104.00698793)

    detector_db50 = cv2.dnn_TextDetectionModel_DB(db50_onnx_path)
    detector_db50.setBinaryThreshold(bin_thresh).setPolygonThreshold(poly_thresh)
    detector_db50.setInputParams(1.0 / 255.0, resolved_size, mean, True)

    detector_db18 = cv2.dnn_TextDetectionModel_DB(db18_onnx_path)
    detector_db18.setBinaryThreshold(bin_thresh).setPolygonThreshold(poly_thresh)
    detector_db18.setInputParams(1.0 / 255.0, resolved_size, mean, True)

    boxes_db18, _ = detector_db18.detect(image)
    boxes_db50, _ = detector_db50.detect(image)

    inpaint_mask = np.zeros(image.shape[:2], dtype=np.uint8)

    for box in boxes_db18 + boxes_db50:
        cv2.fillPoly(inpaint_mask, [np.array(box, np.int32)], 255)

    inpainted_image = cv2.inpaint(
        orig_image, inpaint_mask, inpaintRadius=5, flags=cv2.INPAINT_NS
    )

    os.makedirs(
        os.path.dirname(os.path.abspath(output_inpainted_path)), exist_ok=True
    )

    cv2.imwrite(output_inpainted_path, inpainted_image)
    return output_inpainted_path

##### NOTE: hough transformations are used to remove DOORS from the image!!! this can be an ISSUE if 
##### later on, our actual floorplans end up being more rounded. we use hough transformations to detect the 
##### door's curves to remove them, and this may not work well for other buildings!!! DISCRETION IS KEY!!!!!
def image_to_matrix_txt(
    inpainted_image_path,
    output_txt_path,
    output_lines_png_path=None,
    target_size=None,
    thresh_value=248,
):
    gray = cv2.imread(inpainted_image_path, cv2.IMREAD_GRAYSCALE)
    if gray is None:
        raise FileNotFoundError(
            f"Could not read inpainted image at: {inpainted_image_path}"
        )

    _, binary_img = cv2.threshold(gray, thresh_value, 255, cv2.THRESH_BINARY)
    blur = cv2.GaussianBlur(binary_img, (5, 5), 0)
    edges = cv2.Canny(blur, 50, 150, apertureSize=3)
    lines = cv2.HoughLinesP(
        edges,
        1,
        np.pi / 180,
        threshold=50,
        minLineLength=10,
        maxLineGap=10,
    )

    line_img = np.zeros_like(cv2.cvtColor(binary_img, cv2.COLOR_GRAY2BGR))
    if lines is not None:
        for line in lines:
            x1, y1, x2, y2 = line[0]
            cv2.line(line_img, (x1, y1), (x2, y2), (0, 255, 0), 2)


    src_h, src_w = line_img.shape[:2]
    if target_size is None:
        resolved_size = size16(line_img)
    else:
        resolved_size = (trunc16(target_size[0]), trunc16(target_size[1]))

    line_img = cv2.resize(line_img, (resolved_size[0] // 4, resolved_size[1] // 4), interpolation=cv2.INTER_AREA)

    if output_lines_png_path:
        os.makedirs(
            os.path.dirname(os.path.abspath(output_lines_png_path)), exist_ok=True
        )
        cv2.imwrite(output_lines_png_path, line_img)

    matrix = np.where(line_img[:, :, 1] > 2, 1, 0).astype(int)

    os.makedirs(os.path.dirname(os.path.abspath(output_txt_path)), exist_ok=True)
    np.savetxt(output_txt_path, matrix, fmt="%d")
    return output_txt_path, resolved_size


# ============================================================================================= #
################################## MAIN FUNCTION ################################################
# ============================================================================================= #
def auto_matrix(
    pil_image,
    db50_onnx_path,
    db18_onnx_path,
    output_inpainted_path,
    output_txt_path,
    output_lines_png_path=None,
    onnx_input_size=None,
    matrix_size=None,
    thresh_value=248,
):
    resolved_matrix_size = (
        size16(pil_image)
        if matrix_size is None
        else (trunc16(matrix_size[0]), trunc16(matrix_size[1]))
    )

    inpainted_path = remove_text_with_onnx(
        image_source=pil_image,
        db50_onnx_path=db50_onnx_path,
        db18_onnx_path=db18_onnx_path,
        output_inpainted_path=output_inpainted_path,
        input_size=onnx_input_size,
    )
    return image_to_matrix_txt(
        inpainted_image_path=inpainted_path,
        output_txt_path=output_txt_path,
        output_lines_png_path=output_lines_png_path,
        target_size=resolved_matrix_size,
        thresh_value=thresh_value,
    )