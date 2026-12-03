import os
import tkinter as tk
from tkinter import filedialog, messagebox, ttk

from auto_matrix import auto_matrix
from matrix_editor import MatrixTextEditor
from pdf2image import convert_pdf_to_png

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_WORK_DIR = os.path.join(BASE_DIR, "file_io")


class InitWindow(tk.Frame):
    """Initial mode selection window."""

    def __init__(self, parent, on_choose_onnx, on_choose_mtxt):
        super().__init__(parent, padx=30, pady=30)
        self.pack(fill=tk.BOTH, expand=True)

        tk.Label(
            self,
            text="Floorplan PDF to Navigation Matrix",
            font=("Arial", 16, "bold"),
        ).pack(pady=(0, 8))

        tk.Label(
            self,
            text="Choose a workflow to begin:",
            font=("Arial", 11),
        ).pack(pady=(0, 20))

        tk.Button(
            self,
            text="1.1 Process Floorplan PDF (ONNX -> Auto Matrix)",
            font=("Arial", 11, "bold"),
            bg="#cce5ff",
            padx=16,
            pady=10,
            command=on_choose_onnx,
        ).pack(fill=tk.X, pady=8)

        tk.Button(
            self,
            text="1.2 Open Existing Matrix (.txt) + Optional Overlay",
            font=("Arial", 11, "bold"),
            bg="#d4edda",
            padx=16,
            pady=10,
            command=on_choose_mtxt,
        ).pack(fill=tk.X, pady=8)


class OnnxFileWindow(tk.Frame):
    """Prompts for PDF and DB50/DB18 ONNX models, runs auto_matrix, opens editor."""

    def __init__(self, parent, on_back, on_complete):
        super().__init__(parent, padx=24, pady=20)
        self.on_back = on_back
        self.on_complete = on_complete

        self.pdf_var = tk.StringVar()
        self.db50_var = tk.StringVar()
        self.db18_var = tk.StringVar()
        self.status_var = tk.StringVar(value="Select a PDF and both ONNX models.")

        self._build_ui()

    def _file_row(self, label_text, var, filetypes, title):
        row = tk.Frame(self)
        row.pack(fill=tk.X, pady=6)
        tk.Label(
            row,
            text=label_text,
            width=22,
            anchor="w",
            font=("Arial", 10, "bold"),
        ).pack(side=tk.LEFT)
        tk.Entry(row, textvariable=var, width=48).pack(
            side=tk.LEFT, padx=6, fill=tk.X, expand=True
        )
        tk.Button(
            row,
            text="Browse...",
            command=lambda: self._pick_file(var, filetypes, title),
        ).pack(side=tk.LEFT)

    def _pick_file(self, var, filetypes, title):
        path = filedialog.askopenfilename(title=title, filetypes=filetypes)
        if path:
            var.set(path)

    def _build_ui(self):
        tk.Label(
            self,
            text="1.1 ONNX Floorplan Pipeline",
            font=("Arial", 14, "bold"),
        ).pack(anchor="w", pady=(0, 12))

        self._file_row(
            "Floorplan PDF:",
            self.pdf_var,
            [("PDF Files", "*.pdf"), ("All Files", "*.*")],
            "Select Floorplan PDF",
        )
        self._file_row(
            "DB50 .onnx Model:",
            self.db50_var,
            [("ONNX Models", "*.onnx"), ("All Files", "*.*")],
            "Select DB50 ONNX Model",
        )
        self._file_row(
            "DB18 .onnx Model:",
            self.db18_var,
            [("ONNX Models", "*.onnx"), ("All Files", "*.*")],
            "Select DB18 ONNX Model",
        )

        self.progress = ttk.Progressbar(self, mode="indeterminate")
        self.progress.pack(fill=tk.X, pady=(14, 4))

        tk.Label(self, textvariable=self.status_var, anchor="w", fg="#333333").pack(
            fill=tk.X, pady=(0, 14)
        )

        btn_row = tk.Frame(self)
        btn_row.pack(fill=tk.X)

        tk.Button(btn_row, text="Back", command=self.on_back, padx=14, pady=6).pack(
            side=tk.LEFT
        )
        self.run_btn = tk.Button(
            btn_row,
            text="Run Pipeline & Open Editor",
            bg="#cce5ff",
            font=("Arial", 10, "bold"),
            command=self._run_pipeline,
            padx=16,
            pady=6,
        )
        self.run_btn.pack(side=tk.RIGHT)

    def _run_pipeline(self):
        pdf_path = self.pdf_var.get().strip()
        db50_path = self.db50_var.get().strip()
        db18_path = self.db18_var.get().strip()

        if not (
            os.path.isfile(pdf_path)
            and os.path.isfile(db50_path)
            and os.path.isfile(db18_path)
        ):
            messagebox.showerror(
                "Missing Files",
                "Please select a valid PDF file and both .onnx model files.",
            )
            return

        self.run_btn.config(state=tk.DISABLED)
        self.progress.start(10)
        self.update_idletasks()

        try:
            base_name = os.path.splitext(os.path.basename(pdf_path))[0]
            png_dir = os.path.join(DEFAULT_WORK_DIR, "pdf_pngs")
            cv2_dir = os.path.join(DEFAULT_WORK_DIR, "cv2_io")
            os.makedirs(cv2_dir, exist_ok=True)

            self.status_var.set("Rendering PDF page to image...")
            self.update_idletasks()
            pil_page = convert_pdf_to_png(pdf_path, png_dir, base_name)

            inpainted_path = os.path.join(cv2_dir, f"{base_name}_inpainted.png")
            lines_png_path = os.path.join(cv2_dir, f"{base_name}_lines.png")
            matrix_txt_path = os.path.join(DEFAULT_WORK_DIR, f"{base_name}_matrix.txt")

            self.status_var.set("Running ONNX text removal & generating matrix...")
            self.update_idletasks()
            _, resolved_size = auto_matrix(
                pil_image=pil_page,
                db50_onnx_path=db50_path,
                db18_onnx_path=db18_path,
                output_inpainted_path=inpainted_path,
                output_txt_path=matrix_txt_path,
                output_lines_png_path=lines_png_path,
            )

            self.progress.stop()
            self.status_var.set(
                f"Done! Matrix size: {resolved_size[0]}x{resolved_size[1]}"
            )
            self.on_complete(matrix_txt_path, initial_overlay_path=inpainted_path)
        except Exception as exc:
            self.progress.stop()
            self.run_btn.config(state=tk.NORMAL)
            self.status_var.set("Pipeline failed.")
            messagebox.showerror("Pipeline Error", str(exc))


class MtxtFileWindow(tk.Frame):
    """Prompts for an existing .txt matrix and optional image/PDF overlay."""

    def __init__(self, parent, on_back, on_complete):
        super().__init__(parent, padx=24, pady=20)
        self.on_back = on_back
        self.on_complete = on_complete

        self.txt_var = tk.StringVar()
        self.img_var = tk.StringVar()

        self._build_ui()

    def _file_row(self, label_text, var, filetypes, title):
        row = tk.Frame(self)
        row.pack(fill=tk.X, pady=6)
        tk.Label(
            row,
            text=label_text,
            width=22,
            anchor="w",
            font=("Arial", 10, "bold"),
        ).pack(side=tk.LEFT)
        tk.Entry(row, textvariable=var, width=48).pack(
            side=tk.LEFT, padx=6, fill=tk.X, expand=True
        )
        tk.Button(
            row,
            text="Browse...",
            command=lambda: self._pick_file(var, filetypes, title),
        ).pack(side=tk.LEFT)

    def _pick_file(self, var, filetypes, title):
        path = filedialog.askopenfilename(title=title, filetypes=filetypes)
        if path:
            var.set(path)

    def _build_ui(self):
        tk.Label(
            self,
            text="1.2 Load Existing Matrix (.txt)",
            font=("Arial", 14, "bold"),
        ).pack(anchor="w", pady=(0, 12))

        self._file_row(
            "Matrix .txt File:",
            self.txt_var,
            [("Text Files", "*.txt"), ("All Files", "*.*")],
            "Select Matrix .txt File",
        )
        self._file_row(
            "Overlay Image (Optional):",
            self.img_var,
            [
                ("Supported Files", "*.png *.jpg *.jpeg *.bmp *.tif *.tiff *.pdf"),
                ("All Files", "*.*"),
            ],
            "Select Optional Image or PDF Overlay",
        )

        btn_row = tk.Frame(self)
        btn_row.pack(fill=tk.X, pady=(18, 0))

        tk.Button(btn_row, text="Back", command=self.on_back, padx=14, pady=6).pack(
            side=tk.LEFT
        )
        tk.Button(
            btn_row,
            text="Open in Matrix Editor",
            bg="#d4edda",
            font=("Arial", 10, "bold"),
            command=self._submit,
            padx=16,
            pady=6,
        ).pack(side=tk.RIGHT)

    def _submit(self):
        txt_path = self.txt_var.get().strip()
        img_path = self.img_var.get().strip() or None

        if not os.path.isfile(txt_path):
            messagebox.showerror("Missing .txt File", "Please select a valid .txt matrix file.")
            return

        if img_path and not os.path.isfile(img_path):
            messagebox.showerror(
                "Invalid Overlay", "Selected optional overlay path does not exist."
            )
            return

        self.on_complete(txt_path, initial_overlay_path=img_path)


class FloorplanAppController:
    """Manages transitions between initial window, file windows, and MatrixTextEditor."""

    def __init__(self, root):
        self.root = root
        self.root.title("Floorplan Matrix Tool")
        self.current_frame = None
        self.show_init_window()

    def _clear_frame(self):
        if self.current_frame is not None:
            self.current_frame.destroy()
            self.current_frame = None

    def show_init_window(self):
        self._clear_frame()
        self.root.geometry("640x280")
        self.current_frame = InitWindow(
            self.root,
            on_choose_onnx=self.show_onnx_window,
            on_choose_mtxt=self.show_mtxt_window,
        )

    def show_onnx_window(self):
        self._clear_frame()
        self.root.geometry("720x320")
        self.current_frame = OnnxFileWindow(
            self.root,
            on_back=self.show_init_window,
            on_complete=self.open_editor,
        )
        self.current_frame.pack(fill=tk.BOTH, expand=True)

    def show_mtxt_window(self):
        self._clear_frame()
        self.root.geometry("720x260")
        self.current_frame = MtxtFileWindow(
            self.root,
            on_back=self.show_init_window,
            on_complete=self.open_editor,
        )
        self.current_frame.pack(fill=tk.BOTH, expand=True)

    def open_editor(self, txt_path, initial_overlay_path=None):
        self._clear_frame()
        self.root.geometry("1280x720")
        self.current_frame = MatrixTextEditor(
            self.root,
            txt_path,
            initial_overlay_path=initial_overlay_path,
        )


if __name__ == "__main__":
    root = tk.Tk()
    FloorplanAppController(root)
    root.mainloop()