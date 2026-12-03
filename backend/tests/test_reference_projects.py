import base64
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.api.deps import get_authenticated_user, get_db
from app.api.routes.references import router as router__0
from app.db.base import Base
from app.db.models.users import User


class ReferenceProjectTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.patcher = patch('app.api.routes.references.media_root', return_value=self.root)
        self.patcher.start()
        self.engine = create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool)
        Base.metadata.create_all(self.engine)
        self.db = Session(self.engine)
        self.user = User(email='test@example.test', hashed_password='unused', is_admin=True, is_active=True)
        app = FastAPI()
        app.include_router(router__0)
        app.dependency_overrides[get_authenticated_user] = lambda: self.user
        app.dependency_overrides[get_db] = lambda: self.db
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        self.db.close()
        self.engine.dispose()
        self.patcher.stop()
        self.temp.cleanup()

    def image(self, color='red'):
        output = io.BytesIO()
        Image.new('RGB', (30, 30), color).save(output, format='PNG')
        return base64.b64encode(output.getvalue()).decode()

    def test_crud_and_file_lifecycle(self):
        r = self.client.post('/api/v1/reference-projects', json={'name': ' Example ', 'description': 'First line\nSecond line <script>text</script>', 'logo_base64': self.image()})
        self.assertEqual(r.status_code, 201, r.text)
        p = r.json()
        self.assertEqual(p['name'], 'Example')
        old_file = next(self.root.iterdir())
        self.assertEqual(self.client.get(p['logo_url']).headers['content-type'], 'image/png')
        self.assertEqual(len(self.client.get('/api/v1/reference-projects').json()), 1)
        r = self.client.put(f"/api/v1/reference-projects/{p['id']}", json={'name': 'Edited', 'description': 'Updated'})
        self.assertEqual(r.status_code, 200)
        self.assertTrue(old_file.exists())
        r = self.client.put(f"/api/v1/reference-projects/{p['id']}", json={'name': 'Edited', 'logo_base64': self.image('blue')})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertFalse(old_file.exists())
        self.assertEqual(len(list(self.root.iterdir())), 1)
        self.assertEqual(self.client.delete(f"/api/v1/reference-projects/{p['id']}").status_code, 204)
        self.assertEqual(list(self.root.iterdir()), [])
        self.assertEqual(self.client.get(p['logo_url']).status_code, 404)

    def test_invalid_uploads_do_not_write_files(self):
        for logo in ['', 'invalid base64!', base64.b64encode(b'<svg/>').decode(), base64.b64encode(b'x' * (2 * 1024 * 1024 + 1)).decode()]:
            with self.subTest(logo_size=len(logo or '')):
                r = self.client.post('/api/v1/reference-projects', json={'name': 'Bad', 'logo_base64': logo})
                self.assertEqual(r.status_code, 422)
        self.assertEqual(list(self.root.iterdir()), [])
        self.assertEqual(self.client.get('/api/v1/reference-projects').json(), [])

    def test_non_admins_cannot_read_or_mutate_projects_or_images(self):
        self.user.is_admin = False
        self.assertEqual(self.client.get('/api/v1/reference-projects').status_code, 403)
        self.assertEqual(self.client.get('/api/v1/reference-projects/1/logo').status_code, 403)
        self.assertEqual(self.client.post('/api/v1/reference-projects', json={'name': 'Bad', 'logo_base64': self.image()}).status_code, 403)
        self.assertEqual(self.client.put('/api/v1/reference-projects/1', json={'name': 'Bad'}).status_code, 403)
        self.assertEqual(self.client.delete('/api/v1/reference-projects/1').status_code, 403)

    def test_invalid_replacement_preserves_existing_logo(self):
        p = self.client.post('/api/v1/reference-projects', json={'name': 'Keep', 'logo_base64': self.image()}).json()
        path = next(self.root.iterdir())
        self.assertEqual(self.client.put(f"/api/v1/reference-projects/{p['id']}", json={'name': 'Changed', 'logo_base64': 'broken'}).status_code, 422)
        self.assertTrue(path.exists())
        self.assertEqual(self.client.get('/api/v1/reference-projects').json()[0]['name'], 'Keep')
